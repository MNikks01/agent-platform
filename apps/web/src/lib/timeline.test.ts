import type { EventType, ExecutionEvent } from '@platform/contracts';
import { expect, it } from 'vitest';
import { toTimeline } from './timeline.ts';

let sequence = 0;
const event = (type: EventType, payload = {}): ExecutionEvent => {
  sequence++;
  const createdAt = new Date(Date.UTC(2026, 0, 1) + sequence * 1_000).toISOString();
  return { sequence, type, payload, createdAt };
};

it('joins the start and end of a call, and of an approval, into one line each', () => {
  const tool = { toolExecutionId: 't', tool: 'write', target: 'x' };
  const entries = toTimeline([
    event('execution.started'),
    event('approval.requested', { approvalId: 'a', tool: 'write', target: 'x' }),
    event('execution.waiting'),
    event('approval.decided', { approvalId: 'a', decision: 'APPROVED' }),
    event('tool.started', tool),
    event('tool.failed', { ...tool, error: { message: 'no' } }),
    event('step.completed'),
  ]);
  expect(entries).toMatchObject([
    { label: 'Worker started' },
    { label: 'Approved', state: 'done', ms: 2_000 },
    { label: 'Tried', detail: 'write, x: no', state: 'bad', ms: 1_000 },
  ]);
});

it('shows nothing as unfinished after the run has ended', () => {
  const open = [event('tool.started', { toolExecutionId: 't', tool: 'read' })];
  expect(toTimeline(open)[0]?.state).toBe('live');
  expect(toTimeline([...open, event('execution.cancelled')])[0]?.state).toBe('done');
});
