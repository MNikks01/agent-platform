import { describe, expect, it } from 'vitest';
import { layField, type FieldRun } from './run-field.ts';

const run = (over: Partial<FieldRun>): FieldRun => ({
  id: 'r',
  agentId: 'devops',
  status: 'COMPLETED',
  activeMs: 1_000,
  ...over,
});

describe('layField', () => {
  it('puts the newest run last and each agent in its own lane', () => {
    const { lanes, blocks } = layField([
      run({ id: 'new', agentId: 'supervisor' }),
      run({ id: 'old', agentId: 'devops' }),
    ]);
    expect(lanes).toEqual(['devops', 'supervisor']);
    expect(blocks.map(({ run, slot, lane }) => [run, slot, lane])).toEqual([
      [0, 1, 1],
      [1, 0, 0],
    ]);
  });
  it('makes a longer run taller, and keeps one without working time visible', () => {
    const { blocks } = layField([
      run({ activeMs: 60_000 }),
      run({ activeMs: 5_000 }),
      run({ activeMs: 0, status: 'QUEUED' }),
    ]);
    const [long, short, none] = blocks.map(({ height }) => height);
    expect(long).toBeGreaterThan(short!);
    expect(short).toBeGreaterThan(none!);
    expect(none).toBeGreaterThan(0);
  });
  it('breaks a run that waits for a person into amber slabs that do not touch', () => {
    const { blocks } = layField([run({ status: 'WAITING_FOR_APPROVAL', activeMs: 0 })]);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    expect(blocks.every(({ run, tone }) => run === 0 && tone === 'mark-wait')).toBe(true);
    for (const [at, block] of blocks.slice(1).entries()) {
      expect(block.bottom).toBeGreaterThan(blocks[at]!.bottom + blocks[at]!.height);
    }
  });
  it('has nothing to place without runs', () => {
    expect(layField([])).toEqual({ lanes: [], blocks: [] });
  });
});
