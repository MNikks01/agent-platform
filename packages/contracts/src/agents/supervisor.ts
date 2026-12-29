import { z } from 'zod';

/** What the Supervisor returns. The web app shows it. */

/** How certain a report is of a passage. Set by code. `conflicting`: its sources contradict each other. */
export const grade = z.enum(['verified', 'probable', 'unverified', 'conflicting']);
export type Grade = z.output<typeof grade>;

export const supervisorReport = z.object({
  task: z.string(),
  /** `needs_answer`: it asked back and started nothing. `partly`: some of the work has no result. */
  outcome: z.enum(['answered', 'partly', 'needs_answer', 'failed']),
  /** What a person has to say before the work can begin. */
  questions: z.array(z.string()),
  subtasks: z.array(
    z.object({
      id: z.string(),
      agentId: z.string(),
      agentName: z.string(),
      task: z.string(),
      reason: z.string(),
      /** Subtasks whose reports this one needed first. */
      needs: z.array(z.string()),
      status: z.enum(['completed', 'failed', 'cancelled', 'timed_out', 'skipped']),
      /** The run that did it. Null if none was started. */
      executionId: z.string().nullable(),
      failure: z.string().nullable(),
    }),
  ),
  summary: z.string(),
  /** What the reports themselves call a guess or disputed, collected by code. Absent in older reports. */
  cautions: z.array(z.string()).optional(),
  /** Each rests on a passage that code found in the report of the subtask named. */
  findings: z.array(
    z.object({
      text: z.string(),
      /** The weakest grade of its passages. Absent in older reports. */
      grade: grade.optional(),
      evidence: z.array(
        z.object({ subtask: z.string(), quote: z.string(), grade: grade.optional() }),
      ),
    }),
  ),
  /** Where the reports say different things. It is shown, not settled. `between` can be empty. */
  conflicts: z.array(z.object({ about: z.string(), between: z.array(z.string()) })),
  open: z.array(z.string()),
  gaps: z.array(z.string()),
});
export type SupervisorReport = z.output<typeof supervisorReport>;
