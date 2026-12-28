import { z } from 'zod';

const ms = z.number().nullable();

/** How well the agents did in the last days. Agents whose runs the reader may not see are left out. */
export const performanceQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});
export const performanceSummary = z.object({
  since: z.iso.datetime(),
  /** Whether an agent was left out. */
  hidden: z.boolean(),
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
    z.object({ tool: z.string(), calls: z.number(), failed: z.number(), medianMs: ms, p95Ms: ms }),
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
