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
});
export type EngineeringReport = z.output<typeof engineeringReport>;
