import { RunError, type Agent, type LanguageModel } from '@platform/agent-runtime';
import { drive } from '@platform/agents/evals/shared';
import type { EvaluationRun } from '@platform/contracts';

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
  'agentId' | 'agentVersion' | 'tokens' | 'costMicroUsd' | 'cases'
> & {
  /** Why the evaluation ended early. Its result must not be kept. */
  stopped?: string;
};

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
    tokens: 0,
    costMicroUsd: 0,
    cases: [],
  };
  const run: Run = async (agent, input) => {
    outcome.agentId = agent.id;
    outcome.agentVersion = agent.version;
    const { output, usage } = await drive(agent, { ...input, model: modelName }, model);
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
  return outcome;
}
