import { describe, expect, it } from 'vitest';
import { toTape } from './run-tape.ts';
import type { Entry } from './timeline.ts';

const at = (second: number) => new Date(second * 1_000).toISOString();
const entry = (over: Partial<Entry>): Entry => ({
  key: 1,
  label: 'Used',
  at: at(0),
  state: 'done',
  ...over,
});

describe('toTape', () => {
  it('draws nothing for a run in which nothing took time', () => {
    expect(toTape([])).toBeNull();
    expect(toTape([entry({ label: 'Queued' })])).toBeNull();
  });
  it('gives each tool a lane and places its calls within the whole run', () => {
    const tape = toTape([
      entry({ label: 'Queued' }),
      entry({ detail: 'web.search, example.com', at: at(2), ms: 1_000 }),
      entry({ detail: 'web.fetch, example.com: timed out', at: at(4), ms: 2_000, state: 'bad' }),
      entry({ detail: 'web.search, example.com', at: at(8), ms: 2_000 }),
    ]);
    expect(tape?.totalMs).toBe(10_000);
    expect(tape?.lanes.map(({ name }) => name)).toEqual(['web.search', 'web.fetch']);
    expect(tape?.lanes[0]?.spans).toEqual([
      { from: 0.2, long: 0.1, ms: 1_000, isBad: false },
      { from: 0.8, long: 0.2, ms: 2_000, isBad: false },
    ]);
    expect(tape?.lanes[1]?.spans[0]?.isBad).toBe(true);
  });
  it('keeps the time a person needed apart from the work, also after a refusal', () => {
    const tape = toTape([
      entry({ detail: 'k8s.restart, web', approvalId: 'a', ms: 5_000, state: 'bad' }),
    ]);
    expect(tape?.lanes).toMatchObject([{ name: 'Waited for a person', isWait: true }]);
  });
});
