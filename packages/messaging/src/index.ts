import { context, propagation } from '@opentelemetry/api';
import type { Execution, ExecutionRef, Notifier } from '@platform/agent-runtime';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

/** Each agent has a queue of its own, so a busy one holds up no other and each can have its own workers. */
export const queueOf = (agentId: string) => `executions-${agentId}`;
export const CHANGED_CHANNEL = 'execution-changed';

/** Redis carries identifiers only. Postgres holds the run and decides whether a job still counts. */
export interface ExecutionJob extends ExecutionRef {
  trace: Record<string, string>;
}

/** The queues of all agents, opened when they are first needed. */
export function createQueues(connection: Redis) {
  const open = new Map<string, Queue<ExecutionJob>>();
  return {
    of(agentId: string): Queue<ExecutionJob> {
      let queue = open.get(agentId);
      if (!queue) {
        queue = new Queue(queueOf(agentId), {
          connection,
          defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
        });
        open.set(agentId, queue);
      }
      return queue;
    },
    async close() {
      await Promise.all([...open.values()].map((queue) => queue.close()));
    },
  };
}
export type Queues = ReturnType<typeof createQueues>;

export function createNotifier(queues: Queues, redis: Redis): Notifier {
  return {
    async enqueue({ id, workspaceId, initiatedBy, agentId, queueGeneration }: Execution) {
      const ref: ExecutionRef = { executionId: id, workspaceId, userId: initiatedBy };
      const trace: Record<string, string> = {};
      propagation.inject(context.active(), trace);
      // One id per queueing, so asking twice adds one job.
      await queues.of(agentId).add('run', { ...ref, trace }, { jobId: `${id}_${queueGeneration}` });
    },
    async changed(executionId) {
      await redis.publish(CHANGED_CHANNEL, executionId);
    },
  };
}
