import type { EventType } from '@platform/contracts';

/** A run's own words for itself: its question, or whatever its input says first. */
export function describeInput(input: unknown): string {
  if (typeof input !== 'object' || !input) return 'Run';
  const values = input as Record<string, unknown>;
  if (isText(values.scenario)) return `Check: ${values.scenario}`;
  const text =
    values.question ??
    values.task ??
    values.description ??
    values.request ??
    Object.values(values).find(isText);
  return isText(text) ? text : 'Run';
}
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** What happened, for a reader who has never seen the code. */
export const EVENT_LABEL: Record<EventType, string> = {
  'execution.queued': 'Queued',
  'execution.started': 'Worker started',
  'execution.waiting': 'Paused until someone decides',
  'execution.recovered': 'Worker was lost, so the run was queued again',
  'execution.cancel_requested': 'Cancellation requested',
  'execution.completed': 'Finished',
  'execution.failed': 'Failed',
  'execution.cancelled': 'Cancelled',
  'execution.timed_out': 'Ran out of time',
  'step.completed': 'Step done',
  'tool.started': 'Using',
  'tool.succeeded': 'Used',
  'tool.failed': 'Tried',
  'tool.denied': 'Not allowed to use',
  'tool.outcome_unknown': 'Interrupted while using',
  'approval.requested': 'Asked for approval to use',
  'approval.decided': 'Decision',
  'model.responded': 'Model answered',
};
