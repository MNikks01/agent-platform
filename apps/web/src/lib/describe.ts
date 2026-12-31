import type { EventType, Mode, Verdict } from '@platform/contracts';

const AUDIT_LABEL: Record<string, string> = {
  'workspace.created': 'Created the workspace',
  'workspace.updated': 'Changed the settings',
  'workspace.exported': 'Began to export the workspace',
  'workspace.export_finished': 'Received the whole export',
  'member.role_changed': 'Changed a role',
  'member.removed': 'Removed a member',
  'invitation.created': 'Invited someone',
  'invitation.revoked': 'Withdrew an invitation',
  'invitation.accepted': 'Joined',
  'execution.started': 'Started a run',
  'execution.cancelled': 'Cancelled a run',
  'approval.approved': 'Approved an operation',
  'approval.rejected': 'Rejected an operation',
  'approval.expired': 'Nobody decided in time about an operation',
  'tool.executed': 'An approved operation ran',
  'tool.refused': 'An agent was stopped from using a tool',
  'integration.connected': 'Connected a system',
  'integration.removed': 'Removed a system',
  'alerts.connected': 'Made a key for alerts',
  'alerts.removed': 'Removed the key for alerts',
  'alerts.run_started': 'An alert started a run',
  'agent.settings_changed': 'Changed an agent’s settings',
};
export const describeAudit = (action: string) => AUDIT_LABEL[action] ?? action;

/** A run's own words for itself: its question, or whatever its input says first. */
export function describeInput(input: unknown): string {
  if (typeof input !== 'object' || !input) return 'Run';
  const values = input as Record<string, unknown>;
  if (isText(values.scenario)) return `Check: ${values.scenario}`;
  if (isText(values.restart)) return `Restart ${values.restart}`;
  if (isText(values.endSessionsOf)) return `End sessions of ${values.endSessionsOf}`;
  const text =
    values.question ??
    values.task ??
    values.description ??
    values.request ??
    Object.values(values).find(isText);
  return isText(text) ? text : 'Run';
}
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

export const MODE_LABEL: Record<Mode, string> = {
  RESTRICTED: 'Restricted: only reads, and only what carries little risk',
  ADVISORY: 'Advisory: reads and recommends',
  ASSISTED: 'Assisted: also prepares changes, which a person carries out',
  CONTROLLED: 'Controlled: also carries out changes that a person approved',
};
export const VERDICT_LABEL: Record<Verdict, string> = {
  allow: 'Runs without asking',
  approve: 'Asks for approval every time',
  deny: 'Turned off by the mode of this agent',
};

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
