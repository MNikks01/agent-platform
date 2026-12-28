import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  cancelExecution,
  createExecution,
  createRegistry,
  decideApproval,
  type Agent,
  type LanguageModel,
} from '@platform/agent-runtime';
import type { ExecutionStatus, Role } from '@platform/contracts';
import { createDatabase, schema, withContext } from '@platform/database';
import { createNotifier, createQueue } from '@platform/messaging';
import { createLogger } from '@platform/observability';
import { asc, eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, inject, vi } from 'vitest';
import type { Mailer } from '../src/mailer.ts';
import { startWorker } from '../src/worker.ts';

const {
  agentExecution,
  approval,
  executionEvent,
  toolExecution,
  user,
  workspace,
  workspaceMember,
} = schema;

/** Longer than a busy machine stalls, or a healthy worker loses its run and the test sees it twice. */
export const LEASE_MS = 5_000;

/** Fails every call, so a test that reaches a model by accident notices. */
const noModel: LanguageModel = {
  generate: () => Promise.reject(new Error('This test has no model')),
};

/** A database and Redis of its own: workers recover every run they can see. */
export async function startRuntime(redisDb: number) {
  const name = `runtime_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client(inject('adminUrl'));
  await admin.connect();
  await admin.query(`create database ${name} template runtime_template`);
  const databaseUrl = new URL(inject('databaseUrl'));
  databaseUrl.pathname = `/${name}`;
  const adminUrl = new URL(inject('adminUrl'));
  adminUrl.pathname = `/${name}`;
  const redisUrl = `${inject('redisUrl')}/${redisDb}`;
  const database = createDatabase({
    url: databaseUrl.href,
    maxConnections: 10,
    onIdleError: () => {},
  });
  const { db } = database;
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const queue = createQueue(redis);
  const notifier = createNotifier(queue, redis);
  const log = createLogger(process.env.TEST_LOG_LEVEL ?? 'silent');
  const sent: Parameters<Mailer['send']>[0][] = [];
  const mail = { failing: false };
  const mailer: Mailer = {
    async send(message) {
      if (mail.failing) throw new Error('SMTP down');
      sent.push(message);
    },
  };
  const workers: ReturnType<typeof startWorker>[] = [];

  const [person] = await db
    .insert(user)
    .values({ name: 'Owner', email: `${randomUUID()}@example.com`, emailVerified: true })
    .returning();
  const owner = { userId: person!.id, workspaceId: randomUUID(), requestId: 'test' };
  await withContext(db, owner, async (tx) => {
    await tx.insert(workspace).values({ id: owner.workspaceId, name: 'Acme' });
    await tx.insert(workspaceMember).values({ ...owner, role: 'OWNER' });
  });

  async function addMember(role: Role) {
    const [member] = await db
      .insert(user)
      .values({ name: role, email: `${randomUUID()}@example.com`, emailVerified: true })
      .returning();
    const caller = { ...owner, userId: member!.id };
    await withContext(db, owner, (tx) => tx.insert(workspaceMember).values({ ...caller, role }));
    return caller;
  }

  const read = async (executionId: string) =>
    withContext(db, owner, async (tx) => {
      const byRun = (table: { executionId: AnyPgColumn }) => eq(table.executionId, executionId);
      const [run] = await tx
        .select()
        .from(agentExecution)
        .where(eq(agentExecution.id, executionId));
      const events = await tx
        .select()
        .from(executionEvent)
        .where(eq(executionEvent.executionId, executionId))
        .orderBy(asc(executionEvent.sequence));
      const calls = await tx
        .select()
        .from(toolExecution)
        .where(eq(toolExecution.executionId, executionId))
        .orderBy(asc(toolExecution.id));
      const approvals = await tx.select().from(approval).where(byRun(approval));
      // Whatever happened, the log has no gap and the counter agrees with it.
      expect(events.map((event) => event.sequence)).toEqual(events.map((_, i) => i + 1));
      expect(run!.lastSequence).toBe(events.length);
      return { run: run!, events: events.map((event) => event.type), calls, approvals };
    });

  return {
    db,
    adminUrl: adminUrl.href,
    databaseUrl: databaseUrl.href,
    redisUrl,
    redis,
    queue,
    notifier,
    owner,
    addMember,
    sent,
    mail,
    read,
    worker(agents: Agent[], model: LanguageModel = noModel) {
      const worker = startWorker({
        db,
        redisUrl,
        agents: createRegistry(agents),
        model,
        mailer,
        log,
        concurrency: 5,
        leaseMs: LEASE_MS,
        release: 'test',
      });
      workers.push(worker);
      return worker;
    },
    async start(agent: Agent, input: unknown, caller = owner) {
      const { execution } = await createExecution(db, caller, {
        agent,
        input: agent.input.parse(input),
        maxActivePerWorkspace: 1_000,
      });
      const { id, workspaceId, initiatedBy, queueGeneration } = execution;
      await notifier.enqueue(
        { executionId: id, workspaceId, userId: initiatedBy },
        queueGeneration,
      );
      return id;
    },
    cancel: (executionId: string) => cancelExecution(db, owner, executionId),
    async decide(approvalId: string, decision: 'approve' | 'reject', caller = owner) {
      const { resume } = await decideApproval(db, caller, approvalId, { decision });
      if (!resume) return;
      const { id, workspaceId, initiatedBy, queueGeneration } = resume;
      await notifier.enqueue(
        { executionId: id, workspaceId, userId: initiatedBy },
        queueGeneration,
      );
    },
    waitFor: (executionId: string, status: ExecutionStatus) =>
      vi.waitFor(
        async () => {
          const result = await read(executionId);
          expect(result.run.status, JSON.stringify(result.run.error)).toBe(status);
          return result;
        },
        { timeout: 20_000, interval: 50 },
      ),
    async stop() {
      await Promise.all(workers.map((worker) => worker.stop()));
      await queue.close();
      redis.disconnect();
      await database.close();
      await admin.end();
    },
  };
}
export type Runtime = Awaited<ReturnType<typeof startRuntime>>;
