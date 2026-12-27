import { context, metrics, propagation } from '@opentelemetry/api';
import {
  recoverExecutions,
  runExecution,
  type AgentRegistry,
  type LanguageModel,
} from '@platform/agent-runtime';
import type { Database } from '@platform/database';
import { createNotifier, createQueue, QUEUE_NAME, type ExecutionJob } from '@platform/messaging';
import type { Logger } from '@platform/observability';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { setTimeout as delay } from 'node:timers/promises';
import type { Mailer } from './mailer.ts';
import { purgeExpired, sendDueEmails } from './maintenance.ts';

export interface WorkerOptions {
  db: Database;
  redisUrl: string;
  agents: AgentRegistry;
  model: LanguageModel;
  mailer: Mailer;
  log: Logger;
  concurrency: number;
  leaseMs: number;
  release: string;
}

/** Runs queued executions, recovers lost ones, sends mail and removes expired rows. */
export function startWorker(options: WorkerOptions) {
  const { db, agents, model, mailer, log, leaseMs, release } = options;
  // BullMQ blocks on this connection, so its commands must wait instead of failing.
  const redis = new Redis(options.redisUrl, { maxRetriesPerRequest: null });
  redis.on('error', (err: Error) => log.error({ err }, 'redis connection failed'));
  const queue = createQueue(redis);
  const notifier = createNotifier(queue, redis);
  const heartbeatMs = Math.min(2_000, leaseMs / 5);
  const runtime = { db, agents, model, notifier, log, leaseMs, heartbeatMs, release };
  const shutdown = new AbortController();

  const worker = new Worker<ExecutionJob>(
    QUEUE_NAME,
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
  worker.on('error', (err) => log.error({ err }, 'queue worker error'));
  // The run itself is safe: it stays QUEUED or its lease runs out, and recovery finds it.
  worker.on('failed', (job, err) => log.error({ err, jobId: job?.id }, 'job failed'));

  const depth = metrics.getMeter('worker').createObservableGauge('agent.queue.depth');
  depth.addCallback(async (result) => {
    const counts = await queue.getJobCounts('waiting', 'active');
    for (const [state, value] of Object.entries(counts)) result.observe(value, { state });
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
  const loops = [
    every('recover', heartbeatMs * 2.5, () => recoverExecutions(runtime, leaseMs)),
    every('mail', 2_000, () => sendDueEmails(db, mailer, log, shutdown.signal)),
    every('purge', 60 * 60_000, () => purgeExpired(db)),
  ];

  return {
    redis,
    /** Lets each run reach the end of its step, then hands it back to the queue. */
    async stop() {
      shutdown.abort();
      await Promise.all([worker.close(), ...loops]);
      await queue.close();
      redis.disconnect();
    },
  };
}
