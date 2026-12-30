import type { Entry } from './timeline.ts';

export interface TapeLane {
  name: string;
  /** Time in which the run stood still for a person. */
  isWait: boolean;
  /** Both are parts of the whole, from 0 to 1. */
  spans: { from: number; long: number; ms: number; isBad: boolean }[];
}

/**
 * Where the time of a run went, one lane for each tool. Only what has a beginning and an end is drawn:
 * the room between is the agent's own work, its model, and waiting in the queue.
 */
export function toTape(entries: Entry[]): { totalMs: number; lanes: TapeLane[] } | null {
  const begin = Date.parse(entries[0]?.at ?? '');
  const totalMs = Math.max(
    0,
    ...entries.map(({ at, ms = 0 }) => Date.parse(at) + ms - begin).filter(Number.isFinite),
  );
  const lanes = new Map<string, TapeLane>();
  for (const { at, ms, detail, state, approvalId } of entries) {
    if (ms === undefined || !totalMs) continue;
    const isWait = approvalId !== undefined;
    const name = isWait ? 'Waited for a person' : (detail?.split(/[,:]/)[0] ?? 'Other');
    const lane = lanes.get(name) ?? { name, isWait, spans: [] };
    lane.spans.push({
      from: (Date.parse(at) - begin) / totalMs,
      long: ms / totalMs,
      ms,
      isBad: state === 'bad',
    });
    lanes.set(name, lane);
  }
  return lanes.size ? { totalMs, lanes: [...lanes.values()] } : null;
}
