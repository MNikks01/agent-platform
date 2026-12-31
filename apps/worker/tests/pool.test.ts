import { defineAgent, defineTool, type Agent } from '@platform/agent-runtime';
import { sql } from 'drizzle-orm';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LEASE_MS, startRuntime, type Runtime } from './harness.ts';

/**
 * 14 runs at once share one pool with their heartbeats. If a heartbeat waited for a connection for longer than
 * the lease, another worker would take the run. `POOL_REPORT=1` prints what was measured.
 */
let r: Runtime;
afterEach(async () => {
  vi.restoreAllMocks();
  await r.stop();
});

/** Longer than the lease, so that only heartbeats keep the run. */
const slow = defineTool({
  name: 'slow',
  version: '1',
  description: 'test',
  input: z.object({}),
  output: z.object({}),
  effect: 'reads',
  permission: 'execution:run',
  risk: 'low',
  repeatable: true,
  timeoutMs: LEASE_MS * 3,
  maxOutputBytes: 1_000,
  maxPerMinute: 100,
  target: () => 'test',
  execute: async () => {
    await delay(LEASE_MS + 1_000);
    return {};
  },
});
const agents = ['a', 'b', 'c'].map((id): Agent =>
  defineAgent({
    id: `pool-${id}`,
    version: '1',
    name: id,
    description: 'test',
    isFor: [],
    isNotFor: [],
    data: { readsPrivate: false, asksOutside: false },
    input: z.object({}),
    state: z.object({}),
    output: z.unknown(),
    tools: [slow],
    start: () => ({ next: 'work', state: {} }),
    steps: {
      async work({ call }) {
        await call(slow, {});
        return { done: 'ok' };
      },
    },
  }),
);

it.each([
  { size: 10, held: 0 },
  { size: 10, held: 8 },
  { size: 3, held: 0 },
])('keeps 14 slow runs with a pool of $size, $held of them held', async ({ size, held }) => {
  r = await startRuntime(12, size);
  const waits: number[] = [];
  let mostWaiting = 0;
  // Queries outside a transaction take a connection with a callback, and those that hold them do so here.
  type Take = (this: pg.Pool, done?: unknown) => Promise<pg.PoolClient>;
  const connect = Reflect.get(pg.Pool.prototype, 'connect') as Take;
  const measured: Take = function (done) {
    if (done) return connect.call(this, done);
    const started = performance.now();
    const client = connect.call(this);
    mostWaiting = Math.max(mostWaiting, this.waitingCount);
    void client.then(() => waits.push(performance.now() - started));
    return client;
  };
  vi.spyOn(pg.Pool.prototype, 'connect').mockImplementation(measured as () => never);

  const ids: string[] = [];
  for (let i = 0; i < 14; i++) ids.push(await r.start(agents[i % agents.length]!, {}));
  const over = new AbortController();
  const holding = Array.from({ length: held }, async () => {
    while (!over.signal.aborted) await r.db.execute(sql`select pg_sleep(1)`);
  });
  r.worker(agents);
  const runs = await Promise.all(ids.map((id) => r.waitFor(id, 'COMPLETED')));
  over.abort();
  await Promise.all(holding);

  waits.sort((a, b) => a - b);
  const at = (share: number) => Math.round(waits[Math.ceil(waits.length * share) - 1]!);
  if (process.env.POOL_REPORT) {
    process.stdout.write(
      `pool ${size}, held ${held}: ${waits.length} connections, wait p50 ${at(0.5)} p95 ${at(0.95)} max ${at(1)} ms, at most ${mostWaiting} waiting\n`,
    );
  }
  expect(runs.map(({ run }) => run.crashCount)).toEqual(Array(14).fill(0));
  // A heartbeat goes out every fifth of the lease, so a wait of half of it still leaves room.
  expect(at(1)).toBeLessThan(LEASE_MS / 2);
});
