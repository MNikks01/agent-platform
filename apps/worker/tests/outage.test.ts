import {
  defineAgent,
  recoverExecutions,
  runExecution,
  type FailedRecoveries,
  type RuntimeDependencies,
} from '@platform/agent-runtime';
import { schema, withContext } from '@platform/database';
import { createGuard, createNotifier, createQueues } from '@platform/messaging';
import { eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LEASE_MS, startRuntime, type Runtime } from './harness.ts';
import { openRoad } from './road.ts';

const { agentExecution } = schema;

let r: Runtime;
let road: Awaited<ReturnType<typeof openRoad>>;
let redis: Redis;
beforeAll(async () => void (r = await startRuntime(10)));
afterAll(() => r.stop());
beforeEach(async () => {
  road = await openRoad(r.redisUrl);
  redis = new Redis(road.url, { commandTimeout: 1_000, maxRetriesPerRequest: 1 });
  redis.on('error', () => undefined);
  await redis.ping();
});
afterEach(() => {
  redis.disconnect();
  road.remove();
});

let count = 0;
/** Works for `steps` times `ms`. */
const busy = (steps: number, ms: number) =>
  defineAgent({
    id: `outage-${count++}`,
    defaultMode: 'CONTROLLED',
    version: '1',
    name: 'Outage',
    description: 'test',
    isFor: [],
    isNotFor: [],
    data: { readsPrivate: false, asksOutside: false },
    input: z.object({}),
    state: z.object({ left: z.number() }),
    output: z.unknown(),
    tools: [],
    start: () => ({ next: 'work', state: { left: steps } }),
    steps: {
      async work({ state }) {
        await delay(ms);
        if (state.left <= 1) return { done: 'ok' };
        return { next: 'work', state: { left: state.left - 1 } };
      },
    },
  });
type Busy = ReturnType<typeof busy>;

/** What a worker works with. Its queue was never used, as after a start of the process. */
const dependencies = (agent: Busy): RuntimeDependencies => ({
  db: r.db,
  agents: new Map([[agent.id, agent]]),
  model: { generate: () => Promise.reject(new Error('unused')) },
  notifier: createNotifier(
    createQueues(redis),
    redis,
    createGuard(() => undefined),
  ),
  log: { info() {}, warn() {}, error() {} },
  leaseMs: LEASE_MS,
  heartbeatMs: 500,
  release: 'test',
});
const refTo = (executionId: string) => ({
  executionId,
  workspaceId: r.owner.workspaceId,
  userId: r.owner.userId,
});
/** What dead workers leave behind. */
const abandon = async (ids: string[]) => {
  for (const id of ids) {
    await withContext(r.db, r.owner, (tx) =>
      tx
        .update(agentExecution)
        .set({ status: 'RUNNING', leaseOwner: crypto.randomUUID(), leaseExpiresAt: new Date(0) })
        .where(eq(agentExecution.id, id)),
    );
  }
};
const statusOf = async (id: string) => (await r.read(id)).run.status;

it('keeps a run that was claimed as Redis went away, and finishes it', async () => {
  // Longer than the lease, so only a heartbeat can keep it.
  const agent = busy(1, LEASE_MS + 1_500);
  const id = await r.start(agent, {});
  road.cut();
  await runExecution(dependencies(agent), refTo(id), new AbortController().signal);
  const { run } = await r.read(id);
  expect(run).toMatchObject({ status: 'COMPLETED', crashCount: 0 });
});

it('recovers every lost run in one round without Redis', async () => {
  const agent = busy(1, 1);
  const ids = [await r.start(agent, {}), await r.start(agent, {}), await r.start(agent, {})];
  await abandon(ids);
  road.cut();
  const started = performance.now();
  await recoverExecutions(dependencies(agent), 60_000);
  expect(performance.now() - started).toBeLessThan(8_000);
  expect(await Promise.all(ids.map(statusOf))).toEqual(['QUEUED', 'QUEUED', 'QUEUED']);
});

it('recovers the other runs when one cannot be recovered', async () => {
  const agent = busy(1, 1);
  const ids = [await r.start(agent, {}), await r.start(agent, {}), await r.start(agent, {})];
  await abandon(ids);
  const admin = new pg.Client(r.adminUrl);
  await admin.connect();
  await admin.query(`
    create function refuse() returns trigger language plpgsql as
      $$ begin raise exception 'this row is broken'; end $$;
    create trigger refuse before update on agent_execution
      for each row when (old.id = '${ids[0]}') execute function refuse()`);
  try {
    const deps = dependencies(agent);
    const error = vi.fn();
    const failing: FailedRecoveries = new Map();
    const recover = () =>
      recoverExecutions({ ...deps, log: { ...deps.log, error } }, 60_000, failing);
    await recover();
    expect(await Promise.all(ids.map(statusOf))).toEqual(['RUNNING', 'QUEUED', 'QUEUED']);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ executionId: ids[0] }),
      'could not recover a run',
    );
    // It rests, and rests longer after each failure.
    await recover();
    expect(error).toHaveBeenCalledTimes(1);
    failing.set(ids[0]!, { failures: 3, until: 0 });
    await recover();
    expect(error).toHaveBeenLastCalledWith(
      expect.objectContaining({ failures: 4, pauseMs: 40_000 }),
      'could not recover a run',
    );
    const { rows } = await r.db.execute(sql`select * from count_open_executions()`);
    expect(rows).toContainEqual(expect.objectContaining({ status: 'RUNNING' }));
    await admin.query('drop trigger refuse on agent_execution');
    failing.set(ids[0]!, { failures: 4, until: 0 });
    await recover();
    expect(await statusOf(ids[0]!)).toBe('QUEUED');
    expect(failing.size).toBe(0);
  } finally {
    await admin.query('drop function refuse() cascade');
    await admin.end();
  }
});

it('finishes the work it has, and takes new work when Redis is back', async () => {
  const agent = busy(4, 500);
  const worker = r.worker([agent], undefined, undefined, road.url);
  const first = await r.start(agent, {});
  await r.waitFor(first, 'RUNNING');
  road.cut();
  expect((await r.waitFor(first, 'COMPLETED')).run.crashCount).toBe(0);
  const second = await r.start(agent, {});
  road.mend();
  await r.waitFor(second, 'COMPLETED');
  await worker.stop();
});

it('stops within ten seconds without Redis, and gives its run back', async () => {
  const agent = busy(100, 200);
  const worker = r.worker([agent], undefined, undefined, road.url);
  const id = await r.start(agent, {});
  await r.waitFor(id, 'RUNNING');
  road.cut();
  const started = performance.now();
  await worker.stop();
  expect(performance.now() - started).toBeLessThan(10_000);
  expect(await statusOf(id)).toBe('QUEUED');
});
