import type { ExecutionStatus } from '@platform/contracts';

/** Which status may follow which. The database enforces the same table with a trigger. */
export const TRANSITIONS: Record<ExecutionStatus, readonly ExecutionStatus[]> = {
  QUEUED: ['RUNNING', 'CANCELLED', 'FAILED'],
  RUNNING: [
    'QUEUED',
    'WAITING_FOR_APPROVAL',
    'WAITING_FOR_AGENT',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
  ],
  WAITING_FOR_APPROVAL: ['QUEUED', 'CANCELLED'],
  WAITING_FOR_AGENT: ['QUEUED', 'CANCELLED'],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  TIMED_OUT: [],
};

export const isFinished = (status: ExecutionStatus) => TRANSITIONS[status].length === 0;
