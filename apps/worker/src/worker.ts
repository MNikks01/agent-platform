import { context, metrics, propagation } from '@opentelemetry/api';
import {
  recoverExecutions,
  runExecution,
  type AgentRegistry,
  type FailedRecoveries,
  type LanguageModel,
} from '@platform/agent-runtime';
import type { Database } from '@platform/database';
import {
  createGuard,
  createNotifier,
  createQueues,
  createRoster,
  queueOf,
  type ExecutionJob,
} from '@platform/messaging';
import type { CheckOptions } from '@platform/integrations';
import type { Logger } from '@platform/observability';
import { Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { setTimeout as delay } from 'node:timers/promises';
import type { Mailer } from './mailer.ts';
import { every } from './process.ts';
import { checkConnections } from './connections.ts';
import { sealAuditLogs } from './audit.ts';
import { purgeExpired, purgeExpiredRuns, sendDueEmails } from './maintenance.ts';

export interface WorkerOptions {
  db: Database;
  redisUrl: string;
  /** All agents: a run may ask one whose runs another worker takes. */
  agents: AgentRegistry;
  /** The agents whose runs this worker takes, by id. */
  runs: readonly string[];
  model: LanguageModel;
  mailer: Mailer;
  log: Logger;
  /** Runs of each agent at once. */
  concurrency: number;
  leaseMs: number;
  release: string;
  /** Without it, connections to customers' systems are checked only by hand. */
  connections?: Omit<CheckOptions, 'stop'>;
}

/** How long closing the queues may take once no run is worked on. */
const CLOSE_MS = 3_000;

/**
 * Runs queued executions of the chosen agents. Every worker also recovers lost runs of all agents,
 * sends mail, seals audit logs (`signer.ts` signs them), checks connections and removes expired rows.
 */
export function startWorker(options: WorkerOptions) {
  const { db, agents, runs, model, mailer, log, leaseMs, release } = options;
  // Taking jobs waits as long as it takes, which BullMQ asks for. Everything else gives up soon.
  const waiting = new Redis(options.redisUrl, { maxRetriesPerRequest: null });
  const redis = new Redis(options.redisUrl, { commandTimeout: 1_000, maxRetriesPerRequest: 1 });
  waiting.on('error', (err: Error) => log.error({ err }, 'redis connection failed'));
  // The same trouble, which is logged once.
  redis.on('error', () => undefined);
  const guard = createGuard((isAway, err) => {
    if (isAway) log.error({ err }, 'redis does not answer, runs go on and new ones wait');
    else log.info('redis answers again');
  });
  const queues = createQueues(redis);
  const notifier = createNotifier(queues, redis, guard);
  const heartbeatMs = Math.min(2_000, leaseMs / 5);
  const runtime = { db, agents, model, notifier, log, leaseMs, heartbeatMs, release };
  const shutdown = new AbortController();
  const active = new Set<Promise<void>>();

  const workers = runs.map((agent) => {
    const worker = new Worker<ExecutionJob>(
      queueOf(agent),
      ({ data: { trace, ...ref } }) =>
        context.with(propagation.extract(context.active(), trace), () => {
          const work = runExecution(runtime, ref, shutdown.signal);
          active.add(work);
          return work.finally(() => active.delete(work));
        }),
      {
        connection: waiting,
        concurrency: options.concurrency,
        removeOnComplete: { count: 0 },
        removeOnFail: { count: 0 },
      },
    );
    worker.on('error', (err) => log.error({ err, agent }, 'queue worker error'));
    // The run itself is safe: it stays QUEUED or its lease runs out, and recovery finds it.
    worker.on('failed', (job, err) => log.error({ err, agent, jobId: job?.id }, 'job failed'));
    return worker;
  });

  const depth = metrics.getMeter('worker').createObservableGauge('agent.queue.depth');
  depth.addCallback(async (result) => {
    for (const agent of runs) {
      const counts = await queues.of(agent).getJobCounts('waiting', 'active');
      for (const [state, value] of Object.entries(counts)) result.observe(value, { agent, state });
    }
  });

  // Every worker counts all of them, so take the highest value over the workers, not the sum.
  const open = metrics.getMeter('worker').createObservableGauge('agent.executions.open');
  const oldest = metrics
    .getMeter('worker')
    .createObservableGauge('agent.executions.oldest', { unit: 's' });
  metrics.getMeter('worker').addBatchObservableCallback(
    async (result) => {
      const { rows } = await db.execute<{ status: string; total: string; oldest_seconds: number }>(
        sql`select * from count_open_executions()`,
      );
      for (const { status, total, oldest_seconds } of rows) {
        result.observe(open, Number(total), { status });
        result.observe(oldest, oldest_seconds, { status });
      }
    },
    [open, oldest],
  );

  const failing: FailedRecoveries = new Map();
  const repeat = (name: string, ms: number, task: () => Promise<unknown>) =>
    every({ name, ms, log, stop: shutdown.signal }, task);
  const roster = createRoster(redis, guard).join(runs, options.concurrency);
  const loops = [
    repeat('roster', 10_000, () => roster.here()),
    repeat('recover', heartbeatMs * 2.5, () => recoverExecutions(runtime, leaseMs, failing)),
    repeat('mail', 2_000, () => sendDueEmails(db, mailer, log, shutdown.signal)),
    repeat('seal', 10_000, () => sealAuditLogs(db, log)),
    repeat('connections', 30_000, async () => {
      if (!options.connections) return;
      await checkConnections(db, { ...options.connections, stop: shutdown.signal }, log);
    }),
    repeat('purge', 60 * 60_000, async () => {
      await purgeExpired(db);
      await purgeExpiredRuns(db, log, shutdown.signal);
    }),
  ];

  return {
    redis,
    /** Lets each run reach the end of its step, then hands it back to the queue. */
    async stop() {
      shutdown.abort();
      // Without Redis, closing would wait for ever. Every run has saved its state by then.
      const closed = Promise.all(workers.map((worker) => worker.close())).catch((err: unknown) =>
        log.warn({ err }, 'a queue was not closed'),
      );
      const enough = Promise.allSettled(active).then(() => delay(CLOSE_MS));
      await Promise.all([Promise.race([closed, enough]), ...loops]);
      // Best effort: without it the worker counts as gone a little later.
      await roster.leave().catch(() => undefined);
      waiting.disconnect();
      redis.disconnect();
    },
  };
}
