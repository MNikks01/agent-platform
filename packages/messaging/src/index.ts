import { context, propagation } from '@opentelemetry/api';
import type { ExecutionRef, Notifier } from '@platform/agent-runtime';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const QUEUE_NAME = 'executions';
export const CHANGED_CHANNEL = 'execution-changed';

/** Redis carries identifiers only. Postgres holds the run and decides whether a job still counts. */
export interface ExecutionJob extends ExecutionRef {
  trace: Record<string, string>;
}

export const createQueue = (connection: Redis) =>
  new Queue<ExecutionJob>(QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });

export function createNotifier(queue: Queue<ExecutionJob>, redis: Redis): Notifier {
  return {
    async enqueue(ref, generation) {
      const trace: Record<string, string> = {};
      propagation.inject(context.active(), trace);
      // One id per queueing, so asking twice adds one job.
      await queue.add('run', { ...ref, trace }, { jobId: `${ref.executionId}_${generation}` });
    },
    async changed(executionId) {
      await redis.publish(CHANGED_CHANNEL, executionId);
    },
  };
}
