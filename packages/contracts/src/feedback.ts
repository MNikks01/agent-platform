import { z } from 'zod';

/** What can be wrong with a report. Fixed names, so that the same problem is counted together. */
export const FEEDBACK_PROBLEMS = [
  'WRONG_FINDING',
  'MISSING_FINDING',
  'WEAK_EVIDENCE',
  'WRONG_PRIORITY',
  'UNCLEAR',
  'NOT_WHAT_I_ASKED',
] as const;
export type FeedbackProblem = (typeof FEEDBACK_PROBLEMS)[number];

const rating = z.number().int().min(1).max(5);
export const feedbackInput = z.strictObject({
  helpful: z.boolean(),
  /** 1 is worst, 5 is best. Null: not rated. */
  accuracy: rating.nullable(),
  evidence: rating.nullable(),
  problems: z
    .array(z.enum(FEEDBACK_PROBLEMS))
    .max(FEEDBACK_PROBLEMS.length)
    .transform((problems) => [...new Set(problems)]),
  comment: z.string().trim().max(2_000),
});
export type FeedbackInput = z.output<typeof feedbackInput>;

export const feedback = z.object({
  executionId: z.uuid(),
  agentId: z.string(),
  agentVersion: z.string(),
  userId: z.uuid(),
  userName: z.string(),
  /** Whether the reader wrote it. */
  mine: z.boolean(),
  helpful: z.boolean(),
  accuracy: z.number().nullable(),
  evidence: z.number().nullable(),
  problems: z.array(z.enum(FEEDBACK_PROBLEMS)),
  comment: z.string(),
  updatedAt: z.iso.datetime(),
});
export type Feedback = z.output<typeof feedback>;

export const feedbackQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(90),
  agentId: z.string().min(1).max(100).optional(),
});
/** Agents whose runs the reader may not see are left out. */
export const feedbackSummary = z.object({
  since: z.iso.datetime(),
  /** Of each version of an agent, the newest first. */
  versions: z.array(
    z.object({
      agentId: z.string(),
      agentVersion: z.string(),
      /** Runs that ended with a report, rated or not. */
      reports: z.number(),
      ratings: z.number(),
      helpful: z.number(),
      averageAccuracy: z.number().nullable(),
      averageEvidence: z.number().nullable(),
      problems: z.array(z.object({ problem: z.enum(FEEDBACK_PROBLEMS), ratings: z.number() })),
    }),
  ),
  newest: z.array(feedback),
});
export type FeedbackSummary = z.output<typeof feedbackSummary>;
