import { z } from 'zod';

const ms = z.number().nullable();

/** How well the agents did in the last days. Agents whose runs the reader may not see are left out. */
export const performanceQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  agentId: z.string().min(1).max(100).optional(),
  /** The part of a model's name before the slash. Leaves only runs that asked this provider. */
  provider: z.string().min(1).max(100).optional(),
});
export const performanceSummary = z.object({
  since: z.iso.datetime(),
  /** Whether an agent was left out. */
  hidden: z.boolean(),
  /** What the period can be filtered by, whatever the present filter is. */
  filters: z.object({ agents: z.array(z.string()), providers: z.array(z.string()) }),
  /** Now, whatever the period. Workers serve all workspaces, runs are those of this one. */
  now: z.array(
    z.object({
      agentId: z.string(),
      /** Null when it could not be found out. */
      workers: z.number().nullable(),
      /** Runs these workers can work on at once. */
      places: z.number().nullable(),
      queued: z.number(),
      oldestQueuedMs: ms,
      running: z.number(),
      /** Their worker went silent. Another one takes them over. */
      lost: z.number(),
    }),
  ),
  agents: z.array(
    z.object({
      agentId: z.string(),
      /** Runs that ended, by how. */
      completed: z.number(),
      failed: z.number(),
      cancelled: z.number(),
      /** Time spent working, without waiting for a person or another agent. Finished runs only. */
      averageMs: ms,
      medianMs: ms,
      /** 95 of 100 runs took at most this long. */
      p95Ms: ms,
      p99Ms: ms,
      /** From the request until a worker began. */
      medianQueueMs: ms,
      /** What all runs that ended cost, failed ones too, for each completed one. Null if a price is unknown. */
      costPerCompletedUsd: z.number().nullable(),
    }),
  ),
  failures: z.array(
    z.object({
      agentId: z.string(),
      code: z.string(),
      runs: z.number(),
      /** The newest one, to look at. */
      executionId: z.uuid(),
      lastAt: z.iso.datetime(),
    }),
  ),
  tools: z.array(
    z.object({
      tool: z.string(),
      calls: z.number(),
      failed: z.number(),
      /** Refused by a rule or limit before they began. Not among the calls. */
      refused: z.number(),
      medianMs: ms,
      p95Ms: ms,
    }),
  ),
  models: z.array(
    z.object({
      model: z.string(),
      calls: z.number(),
      failed: z.number(),
      /** The most frequent reason. */
      error: z.string().nullable(),
      medianMs: ms,
      p95Ms: ms,
    }),
  ),
  approvals: z.object({
    approved: z.number(),
    rejected: z.number(),
    expired: z.number(),
    cancelled: z.number(),
    pending: z.number(),
    /** From the request until a person decided. */
    medianDecisionMs: ms,
  }),
});
export type PerformanceSummary = z.output<typeof performanceSummary>;
