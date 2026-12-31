import type { EvaluationRun } from '@platform/contracts';
import { expect, it } from 'vitest';
import { caseRows, changes, passed, testedModels, toolUse } from './evaluations.ts';

const run = (
  model: string,
  results: Record<string, boolean>,
  versions: Partial<EvaluationRun> = {},
): EvaluationRun => ({
  prompts: null,
  dataset: null,
  agentId: 'devops',
  agentVersion: '1',
  model,
  finishedAt: '2026-12-27T08:00:00Z',
  commit: 'abc',
  tokens: null,
  costMicroUsd: 0,
  cases: Object.entries(results).map(([name, ok]) => ({ name, problems: ok ? [] : ['wrong'] })),
  ...versions,
});

it('lines up the cases of all runs, also those that one of them lacks', () => {
  const runs = [run('m', { a: true, c: false }), run('m', { a: false, b: true })];
  expect(passed(runs[0]!)).toBe(1);
  expect(caseRows(runs)).toEqual([
    { name: 'a', results: [{ ok: true }, { ok: false }] },
    { name: 'c', results: [{ ok: false }, undefined] },
    { name: 'b', results: [undefined, { ok: true }] },
  ]);
});

it('compares only with the last run of the same model', () => {
  const now = run('m', { a: true, b: false, c: false });
  const other = run('other', { a: true, b: true, c: true });
  const before = run('m', { a: false, b: true });
  expect(changes([now, other, before])).toMatchObject({ broken: ['b'], fixed: ['a'] });
  expect(changes([now, other])).toBeNull();
  expect(changes([])).toBeNull();
});

it('says whether the cases and prompts were the same, and when nobody knows', () => {
  const compare = (now: Partial<EvaluationRun>, then: Partial<EvaluationRun>) =>
    changes([run('m', { a: true }, now), run('m', { a: true }, then)]);
  const first = { dataset: 'x', prompts: ['1', '2'] };
  expect(compare(first, first)).toMatchObject({ sameCases: true, newPrompts: false });
  // A step that did not run this time is not a new prompt.
  expect(compare({ ...first, prompts: ['1'] }, first)).toMatchObject({ newPrompts: false });
  expect(compare({ dataset: 'y', prompts: ['1', '3'] }, first)).toMatchObject({
    sameCases: false,
    newPrompts: true,
  });
  expect(compare(first, {})).toMatchObject({ sameCases: false, newPrompts: null });
});

it('names a model as tested only with a result for exactly this version', () => {
  const newest = run('m', { a: true }, { agentVersion: '2' });
  const runs = [
    newest,
    run('m', { a: false }, { agentVersion: '2' }),
    run('old', { a: true }, { agentVersion: '1' }),
  ];
  expect(testedModels(runs, '2')).toEqual([newest]);
  expect(testedModels(runs, '3')).toEqual([]);
});

it('adds up the use of tools, and does not call missing numbers zero', () => {
  const both = run('m', { a: true, b: true });
  expect(toolUse(both)).toBeNull();
  const tools = { calls: 2, failed: 1, repeated: 0 };
  const cases = both.cases.map((item) => ({ ...item, tools }));
  expect(toolUse({ ...both, cases })).toEqual({ calls: 4, failed: 2, repeated: 0 });
});
