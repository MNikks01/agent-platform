import { context, propagation } from '@opentelemetry/api';
import type { Execution, ExecutionRef, Notifier } from '@platform/agent-runtime';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import type { Guard } from './guard.ts';

export { createGuard, type Guard } from './guard.ts';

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

/** Never keeps anyone waiting for long. What it misses, recovery and the timer of open streams make up for. */
export function createNotifier(queues: Queues, redis: Redis, guard: Guard): Notifier {
  return {
    async enqueue({ id, workspaceId, initiatedBy, agentId, queueGeneration }: Execution) {
      const ref: ExecutionRef = { executionId: id, workspaceId, userId: initiatedBy };
      const trace: Record<string, string> = {};
      propagation.inject(context.active(), trace);
      // One id per queueing, so asking twice adds one job.
      const jobId = `${id}_${queueGeneration}`;
      await guard(() => queues.of(agentId).add('run', { ...ref, trace }, { jobId }));
    },
    async changed(executionId) {
      await guard(() => redis.publish(CHANGED_CHANNEL, executionId));
    },
  };
}

const ROSTER = 'workers';
/** A worker that has not called for so long counts as gone. */
const ROSTER_MS = 30_000;

/** Which workers are there. Kept in Redis only: it says what is true now, and nothing depends on it. */
export function createRoster(redis: Redis, guard: Guard) {
  return {
    /** To be repeated well within the time after which a worker counts as gone. */
    join(agents: readonly string[], places: number) {
      const entry = JSON.stringify({ id: randomUUID(), agents, places });
      return {
        async here() {
          const now = Date.now();
          await guard(() =>
            redis
              .multi()
              .zadd(ROSTER, now, entry)
              .zremrangebyscore(ROSTER, '-inf', now - ROSTER_MS)
              .exec(),
          );
        },
        leave: () => guard(() => redis.zrem(ROSTER, entry)),
      };
    },
    async present(): Promise<{ agents: string[]; places: number }[]> {
      const entries = await guard(() =>
        redis.zrangebyscore(ROSTER, Date.now() - ROSTER_MS, '+inf'),
      );
      return entries.map((entry) => JSON.parse(entry) as { agents: string[]; places: number });
    },
  };
}
export type Roster = ReturnType<typeof createRoster>;
