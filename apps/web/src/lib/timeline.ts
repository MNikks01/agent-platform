import type { ExecutionEvent } from '@platform/contracts';
import { EVENT_LABEL } from './describe.ts';

export interface Entry {
  key: number;
  label: string;
  detail?: string;
  at: string;
  /** How long it took, for things with a beginning and an end. */
  ms?: number;
  state: 'done' | 'live' | 'waiting' | 'bad';
  toolExecutionId?: string;
  approvalId?: string;
  /** The run of another agent that this call started. */
  childExecutionId?: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const BAD = [
  'tool.failed',
  'tool.denied',
  'tool.outcome_unknown',
  'execution.failed',
  'execution.timed_out',
];

/** Turns the event log into what a person reads: a call is one line, not a start and an end. */
export function toTimeline(events: ExecutionEvent[]): Entry[] {
  const entries: Entry[] = [];
  const calls = new Map<string, Entry>();
  const approvals = new Map<string, Entry>();
  for (const { sequence, type, payload, createdAt } of events) {
    // Steps structure the code, not the story; the calls inside them are shown.
    if (type === 'step.completed') continue;
    const label = EVENT_LABEL[type];
    const state = BAD.includes(type) ? 'bad' : 'done';
    const callId = text(payload.toolExecutionId);
    const approvalId = text(payload.approvalId);
    const error = payload.error as { message: string } | undefined;

    const call = callId && calls.get(callId);
    if (call) {
      if (type === 'tool.started') continue;
      Object.assign(call, { label, state, ms: Date.parse(createdAt) - Date.parse(call.at) });
      if (error) call.detail = `${call.detail ?? ''}: ${error.message}`;
      continue;
    }
    if (type === 'approval.decided') {
      const request = approvalId && approvals.get(approvalId);
      if (request) {
        const approved = payload.decision === 'APPROVED';
        request.state = approved ? 'done' : 'bad';
        request.label = approved ? 'Approved' : 'Rejected';
        request.ms = Date.parse(createdAt) - Date.parse(request.at);
      }
      continue;
    }
    // The request itself already says that the run waits.
    if (type === 'execution.waiting') continue;
    const entry: Entry = { key: sequence, label, at: createdAt, state };
    const tool = text(payload.tool);
    if (tool) entry.detail = [tool, text(payload.target)].filter(Boolean).join(', ');
    else if (error) entry.detail = error.message;
    else if (type === 'model.responded') {
      entry.detail = `${text(payload.model)}, ${Number(payload.inputTokens) + Number(payload.outputTokens)} tokens`;
    }
    if (type === 'tool.started') entry.state = 'live';
    const childExecutionId = text(payload.childExecutionId);
    if (childExecutionId) entry.childExecutionId = childExecutionId;
    if (callId) {
      entry.toolExecutionId = callId;
      calls.set(callId, entry);
    }
    if (type === 'approval.requested' && approvalId) {
      entry.state = 'waiting';
      entry.approvalId = approvalId;
      approvals.set(approvalId, entry);
    }
    entries.push(entry);
  }
  // Nothing is in progress once the run has ended.
  const last = events.at(-1)?.type;
  if (last && /^execution\.(completed|failed|cancelled|timed_out)$/.test(last)) {
    for (const entry of entries) {
      if (entry.state === 'live' || entry.state === 'waiting') entry.state = 'done';
    }
  }
  return entries;
}
