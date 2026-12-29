import type { FeedbackProblem } from '@platform/contracts';

export const PROBLEM_LABEL: Record<FeedbackProblem, string> = {
  WRONG_FINDING: 'Something in it is wrong',
  MISSING_FINDING: 'Something is missing',
  WEAK_EVIDENCE: 'The evidence does not support it',
  WRONG_PRIORITY: 'Something is rated too high or too low',
  UNCLEAR: 'Hard to understand',
  NOT_WHAT_I_ASKED: 'Not what was asked',
};
/** The columns of ratings from 1 to 5. */
export const stars = (value: number | null) =>
  value === null ? 'Not rated' : `${Number(value.toFixed(1))} of 5`;
