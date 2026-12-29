import { RunError, type Agent, type LanguageModel } from '@platform/agent-runtime';
import { drive } from '@platform/agents/evals/shared';
import type { EvaluationRun } from '@platform/contracts';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

/** Runs an agent with the chosen model and gives its report. */
type Run = (agent: Agent, input: object) => Promise<unknown>;

export interface Case {
  name: string;
  /** What is wrong with the agent's report. Nothing, when the case passes. */
  judge: (run: Run) => Promise<string[]>;
}

/** The model could not be asked, which says nothing about the agent. */
const UNREACHABLE = new Set([
  'MODEL_FAILED',
  'MODEL_NO_CREDIT',
  'MODEL_KEY_REJECTED',
  'MODEL_UNAVAILABLE',
]);

export type Outcome = Pick<
  EvaluationRun,
  'agentId' | 'agentVersion' | 'prompts' | 'tokens' | 'costMicroUsd' | 'cases'
> & {
  /** Why the evaluation ended early. Its result must not be kept. */
  stopped?: string;
};

const fingerprint = (...parts: (string | Buffer)[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update('\0');
  return hash.digest('hex').slice(0, 8);
};

/** Some prompts name the day or the minute, which does not make another version of them. */
export const promptVersion = (system: string) =>
  fingerprint(system.replace(/\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}Z)?/g, 'DATE'));

/** Changes with any file that says what a case holds, expects or how it is judged. */
export function datasetOf(folders: URL[], files: URL[]): string {
  const cases = folders.flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => !name.endsWith('.test.ts'))
      .toSorted()
      .map((name) => new URL(name, folder)),
  );
  return fingerprint(...[...cases, ...files].map((file) => readFileSync(file)));
}

export async function evaluate(
  cases: readonly Case[],
  {
    model,
    modelName,
    parallel = false,
  }: { model: LanguageModel; modelName: string; parallel?: boolean },
  onResult: (result: EvaluationRun['cases'][number]) => void,
): Promise<Outcome> {
  const outcome: Outcome = {
    agentId: '',
    agentVersion: '',
    prompts: [],
    tokens: 0,
    costMicroUsd: 0,
    cases: [],
  };
  const prompts = new Set<string>();
  const observed: LanguageModel = {
    generate(request, ...rest) {
      prompts.add(promptVersion(request.system));
      return model.generate(request, ...rest);
    },
  };
  const run: Run = async (agent, input) => {
    outcome.agentId = agent.id;
    outcome.agentVersion = agent.version;
    const { output, usage } = await drive(agent, { ...input, model: modelName }, observed);
    outcome.tokens = (outcome.tokens ?? 0) + usage.tokens;
    outcome.costMicroUsd =
      outcome.costMicroUsd === null || usage.costMicroUsd === null
        ? null
        : outcome.costMicroUsd + usage.costMicroUsd;
    return output;
  };
  const judge = async ({ name, judge }: Case) => {
    if (outcome.stopped) return;
    try {
      const result = { name, problems: await judge(run) };
      outcome.cases.push(result);
      onResult(result);
    } catch (error) {
      if (error instanceof RunError && UNREACHABLE.has(error.code)) {
        outcome.stopped = `${error.code}: ${error.message}`;
        return;
      }
      const result = { name, problems: [`the run failed: ${String(error)}`] };
      outcome.cases.push(result);
      onResult(result);
    }
  };
  if (parallel) await Promise.all(cases.map(judge));
  else for (const test of cases) await judge(test);
  outcome.prompts = [...prompts].toSorted();
  return outcome;
}
