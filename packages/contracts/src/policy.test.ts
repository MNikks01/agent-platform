import { describe, expect, it } from 'vitest';
import { RISK_LEVELS } from './executions.ts';
import { decide, EFFECTS, MODES, stricter } from './policy.ts';

describe('execution modes', () => {
  it('decide exactly as documented', () => {
    const table = MODES.map((mode) => [
      mode,
      ...EFFECTS.map((effect) =>
        RISK_LEVELS.map((risk) => decide(mode, { effect, risk })).join(' '),
      ),
    ]);
    // Each cell lists low, medium, high and critical risk.
    expect(table).toEqual([
      ['RESTRICTED', 'allow approve deny deny', 'deny deny deny deny', 'deny deny deny deny'],
      ['ADVISORY', 'allow allow approve approve', 'deny deny deny deny', 'deny deny deny deny'],
      [
        'ASSISTED',
        'allow allow approve approve',
        'allow allow approve approve',
        'deny deny deny deny',
      ],
      [
        'CONTROLLED',
        'allow allow approve approve',
        'allow allow approve approve',
        'approve approve approve approve',
      ],
    ]);
  });

  it('never let a stricter mode allow more', () => {
    const rank = { deny: 0, approve: 1, allow: 2 };
    for (const effect of EFFECTS) {
      for (const risk of RISK_LEVELS) {
        const ranks = MODES.map((mode) => rank[decide(mode, { effect, risk })]);
        expect(ranks, `${effect} ${risk}`).toEqual(ranks.toSorted());
      }
    }
    expect(stricter('CONTROLLED', 'ADVISORY')).toBe('ADVISORY');
    expect(stricter('RESTRICTED', 'ASSISTED')).toBe('RESTRICTED');
  });
});
