import type { ExecutionStatus } from '@platform/contracts';

export interface FieldRun {
  id: string;
  agentId: string;
  status: ExecutionStatus;
  activeMs: number;
}
export type FieldTone = 'mark' | 'mark-bad' | 'mark-quiet' | 'mark-wait' | 'accent-strong';

export interface Block {
  /** Which run, as an index into the runs that were given. */
  run: number;
  /** From the oldest at 0. */
  slot: number;
  lane: number;
  bottom: number;
  height: number;
  tone: FieldTone;
}

const TONE: Record<ExecutionStatus, FieldTone> = {
  QUEUED: 'accent-strong',
  RUNNING: 'accent-strong',
  WAITING_FOR_AGENT: 'accent-strong',
  WAITING_FOR_APPROVAL: 'mark-wait',
  COMPLETED: 'mark',
  FAILED: 'mark-bad',
  TIMED_OUT: 'mark-bad',
  CANCELLED: 'mark-quiet',
};
const TALLEST = 3.6;
const LOWEST = 0.18;
const SLAB = 0.26;
const GAP = 0.16;

/**
 * Places runs, newest first as the server gives them, in time order and in one lane for each agent.
 * Height grows with the square root of the working time, or one long run would flatten all others.
 */
export function layField(runs: FieldRun[]): { lanes: string[]; blocks: Block[] } {
  const lanes = [...new Set(runs.map(({ agentId }) => agentId))].sort();
  const longest = Math.max(1, ...runs.map(({ activeMs }) => activeMs));
  const blocks = runs.flatMap(({ agentId, status, activeMs }, run): Block[] => {
    const place = {
      run,
      slot: runs.length - 1 - run,
      lane: lanes.indexOf(agentId),
      tone: TONE[status],
    };
    const height = LOWEST + Math.sqrt(Math.max(0, activeMs) / longest) * (TALLEST - LOWEST);
    if (status !== 'WAITING_FOR_APPROVAL') return [{ ...place, bottom: 0, height }];
    // Broken into slabs, like the tape: it waits for a person. Never fewer than three.
    const slabs = Math.max(3, Math.round(height / (SLAB + GAP)));
    return Array.from({ length: slabs }, (_, at) => ({
      ...place,
      bottom: at * (SLAB + GAP),
      height: SLAB,
    }));
  });
  return { lanes, blocks };
}
