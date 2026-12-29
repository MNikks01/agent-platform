import { context, metrics, propagation } from '@opentelemetry/api';
import {
  recoverExecutions,
  runExecution,
  type AgentRegistry,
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
import { Redis } from 'ioredis';
import { setTimeout as delay } from 'node:timers/promises';
import type { Mailer } from './mailer.ts';
import { checkConnections } from './connections.ts';
import { completeAuditSeals, sealAuditLogs, type AuditProtection } from './audit.ts';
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
  /** Without it, seals of the audit log stay unsigned. */
  audit?: AuditProtection;
  /** Without it, connections to customers' systems are checked only by hand. */
  connections?: Omit<CheckOptions, 'stop'>;
}

/** How long closing the queues may take once no run is worked on. */
const CLOSE_MS = 3_000;

/**
 * Runs queued executions of the chosen agents. Every worker also recovers lost runs of all agents,
 * sends mail, seals audit logs, checks connections and removes expired rows.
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

  /** Repeats a task until shutdown. One failure is logged and the next round tries again. */
  const every = async (name: string, ms: number, task: () => Promise<unknown>) => {
    while (!shutdown.signal.aborted) {
      await task().catch((err: unknown) =>
        log.error({ err, task: name }, 'background task failed'),
      );
      await delay(ms, undefined, { signal: shutdown.signal }).catch(() => undefined);
    }
  };
  const roster = createRoster(redis, guard).join(runs, options.concurrency);
  const loops = [
    every('roster', 10_000, () => roster.here()),
    every('recover', heartbeatMs * 2.5, () => recoverExecutions(runtime, leaseMs)),
    every('mail', 2_000, () => sendDueEmails(db, mailer, log, shutdown.signal)),
    every('seal', 10_000, async () => {
      await sealAuditLogs(db, log);
      if (options.audit) await completeAuditSeals(db, options.audit, log);
    }),
    every('connections', 30_000, async () => {
      if (!options.connections) return;
      await checkConnections(db, { ...options.connections, stop: shutdown.signal }, log);
    }),
    every('purge', 60 * 60_000, async () => {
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
