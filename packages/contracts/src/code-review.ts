import { z } from 'zod';

/** What Software Engineering returns when it was asked to review. The web app shows it. */
export const codeReview = z.object({
  repository: z.string(),
  commit: z.string(),
  /** The commit it was compared with. Null for a review of the whole repository. */
  base: z.string().nullable(),
  summary: z.string(),
  findings: z.array(
    z.object({
      severity: z.enum(['high', 'medium', 'low']),
      category: z.enum(['bug', 'security', 'performance', 'design', 'tests']),
      file: z.string(),
      /** Where the quoted code stands. Found by code, not named by the model. */
      line: z.number(),
      quote: z.string(),
      problem: z.string(),
      suggestion: z.string(),
      /** Whether the change under review touched these lines. Null without a change. */
      inChange: z.boolean().nullable(),
    }),
  ),
  /** Files that were opened, of all in the repository. The rest was at most searched. */
  opened: z.array(z.string()),
  files: z.number(),
  gaps: z.array(z.string()),
  /** What is publicly known about the packages it names. Absent for a review of a change. */
  dependencies: z.array(z.string()).optional(),
});
export type CodeReview = z.output<typeof codeReview>;
