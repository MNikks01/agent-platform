import { context, metrics, propagation } from '@opentelemetry/api';
import {
  recoverExecutions,
  runExecution,
  type AgentRegistry,
  type LanguageModel,
} from '@platform/agent-runtime';
import type { Database } from '@platform/database';
import {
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

/**
 * Runs queued executions of the chosen agents. Every worker also recovers lost runs of all agents,
 * sends mail, seals audit logs, checks connections and removes expired rows.
 */
export function startWorker(options: WorkerOptions) {
  const { db, agents, runs, model, mailer, log, leaseMs, release } = options;
  // BullMQ blocks on this connection, so its commands must wait instead of failing.
  const redis = new Redis(options.redisUrl, { maxRetriesPerRequest: null });
  redis.on('error', (err: Error) => log.error({ err }, 'redis connection failed'));
  const queues = createQueues(redis);
  const notifier = createNotifier(queues, redis);
  const heartbeatMs = Math.min(2_000, leaseMs / 5);
  const runtime = { db, agents, model, notifier, log, leaseMs, heartbeatMs, release };
  const shutdown = new AbortController();

  const workers = runs.map((agent) => {
    const worker = new Worker<ExecutionJob>(
      queueOf(agent),
      ({ data: { trace, ...ref } }) =>
        context.with(propagation.extract(context.active(), trace), () =>
          runExecution(runtime, ref, shutdown.signal),
        ),
      {
        connection: redis,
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
  const roster = createRoster(redis).join(runs, options.concurrency);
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
      await Promise.all([...workers.map((worker) => worker.close()), ...loops]);
      // Best effort: without it the worker counts as gone a little later.
      await roster.leave().catch(() => undefined);
      await queues.close();
      redis.disconnect();
    },
  };
}
