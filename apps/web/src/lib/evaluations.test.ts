import type { EvaluationRun } from '@platform/contracts';
import { expect, it } from 'vitest';
import { caseRows, changes, passed } from './evaluations.ts';

const run = (model: string, results: Record<string, boolean>): EvaluationRun => ({
  agentId: 'devops',
  agentVersion: '1',
  model,
  finishedAt: '2026-12-27T08:00:00Z',
  commit: 'abc',
  tokens: null,
  costMicroUsd: 0,
  cases: Object.entries(results).map(([name, ok]) => ({ name, problems: ok ? [] : ['wrong'] })),
});

it('lines up the cases of all runs, also those that one of them lacks', () => {
  const runs = [run('m', { a: true, c: false }), run('m', { a: false, b: true })];
  expect(passed(runs[0]!)).toBe(1);
  expect(caseRows(runs)).toEqual([
    { name: 'a', results: [true, false] },
    { name: 'c', results: [false, undefined] },
    { name: 'b', results: [undefined, true] },
  ]);
});

it('compares only with the last run of the same model', () => {
  const now = run('m', { a: true, b: false, c: false });
  const other = run('other', { a: true, b: true, c: true });
  const before = run('m', { a: false, b: true });
  expect(changes([now, other, before])).toEqual({ broken: ['b'], fixed: ['a'] });
  expect(changes([now, other])).toBeNull();
  expect(changes([])).toBeNull();
});
