import type { EvaluationRun } from '@platform/contracts';

export const passed = (run: EvaluationRun) =>
  run.cases.filter(({ problems }) => !problems.length).length;

/** Each case with its result in every run, or undefined where a run did not have it. */
export function caseRows(
  runs: EvaluationRun[],
): { name: string; results: (boolean | undefined)[] }[] {
  const byName = runs.map(
    ({ cases }) => new Map(cases.map(({ name, problems }) => [name, !problems.length])),
  );
  const names = new Set(byName.flatMap((cases) => [...cases.keys()]));
  return [...names].map((name) => ({ name, results: byName.map((cases) => cases.get(name)) }));
}

/** What changed since the last run with the same model. Another model would not be comparable. */
export function changes([newest, ...older]: EvaluationRun[]) {
  const before = older.find(({ model }) => model === newest?.model);
  if (!newest || !before) return null;
  const rows = caseRows([newest, before]);
  const having = (now: boolean, then: boolean) =>
    rows.filter(({ results }) => results[0] === now && results[1] === then).map(({ name }) => name);
  const known = before.prompts;
  return {
    broken: having(false, true),
    fixed: having(true, false),
    /** False when the cases differ, or when either test did not record them. */
    sameCases: newest.dataset !== null && newest.dataset === before.dataset,
    newPrompts: known && newest.prompts ? newest.prompts.some((id) => !known.includes(id)) : null,
  };
}
