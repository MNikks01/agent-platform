import { z } from 'zod';

/** What Software Engineering returns. The web app shows it. */

export const commandResult = z.object({
  exitCode: z.number(),
  /** The end of what it printed. */
  output: z.string(),
});

export const engineeringReport = z.object({
  /** Absent in older reports, which are all fixes. */
  kind: z.enum(['fix', 'change']).optional(),
  repository: z.string(),
  commit: z.string(),
  commands: z.object({ install: z.string(), test: z.string() }),
  /**
   * Decided by exit codes in a fresh copy of the repository, never by the model.
   * `verified`: the patch applies and the tests pass.
   */
  outcome: z.enum(['verified', 'tests_failed', 'no_change']),
  summary: z.string(),
  patch: z.string(),
  before: commandResult,
  after: commandResult.optional(),
  /** The tests failed without the change to the code and pass with it. */
  reproduced: z.boolean(),
  /** Read from the patch by code: weaker tests, new packages. Absent in older reports. */
  warnings: z.array(z.string()).optional(),
  /** From a second reading of the patch by the model. */
  concerns: z.array(z.string()),
  /** Absent if none was asked for. Either the address, or why there is none. */
  pullRequest: z
    .union([
      z.object({ url: z.string().startsWith('https://github.com/'), problem: z.null() }),
      z.object({ url: z.null(), problem: z.string() }),
    ])
    .optional(),
});
export type EngineeringReport = z.output<typeof engineeringReport>;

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
  /** Source files that no test reaches through its imports, found by code. Absent for a change. */
  untested: z
    .object({
      /** How many test files there are. */
      tests: z.number(),
      total: z.number(),
      /** The first of them, those that most others need first. */
      files: z.array(z.object({ path: z.string(), lines: z.number(), neededBy: z.number() })),
    })
    .optional(),
});
export type CodeReview = z.output<typeof codeReview>;
