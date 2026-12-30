import type { EvaluationRun } from '@platform/contracts';

export const passed = (run: EvaluationRun) =>
  run.cases.filter(({ problems }) => !problems.length).length;

/** What all cases did with tools, or null for a test that did not record it. */
export function toolUse({ cases }: EvaluationRun) {
  const sum = { calls: 0, failed: 0, repeated: 0 };
  for (const { tools } of cases) {
    if (!tools) return null;
    sum.calls += tools.calls;
    sum.failed += tools.failed;
    sum.repeated += tools.repeated;
  }
  return sum;
}

export type Result = Pick<EvaluationRun['cases'][number], 'tries' | 'passed'> & { ok: boolean };

/** Each case with its result in every run, or undefined where a run did not have it. */
export function caseRows(
  runs: EvaluationRun[],
): { name: string; results: (Result | undefined)[] }[] {
  const byName = runs.map(
    ({ cases }) =>
      new Map(
        cases.map(({ name, problems, tries, passed }) => [
          name,
          { ok: !problems.length, tries, passed },
        ]),
      ),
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
    rows
      .filter(({ results }) => results[0]?.ok === now && results[1]?.ok === then)
      .map(({ name }) => name);
  const known = before.prompts;
  return {
    broken: having(false, true),
    fixed: having(true, false),
    /** False when the cases differ, or when either test did not record them. */
    sameCases: newest.dataset !== null && newest.dataset === before.dataset,
    newPrompts: known && newest.prompts ? newest.prompts.some((id) => !known.includes(id)) : null,
  };
}

/** Models that were tested with exactly this version of the agent, each with its newest result. */
export function testedModels(runs: EvaluationRun[], version: string): EvaluationRun[] {
  const own = runs.filter(({ agentVersion }) => agentVersion === version);
  return own.filter((run, at) => own.findIndex(({ model }) => model === run.model) === at);
}
