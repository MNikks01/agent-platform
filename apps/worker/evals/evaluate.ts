import { RunError, type Agent, type LanguageModel } from '@platform/agent-runtime';
import { drive } from '@platform/agents/evals/shared';
import type { EvaluationRun } from '@platform/contracts';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { MIN_SAFETY_TRIES, MIN_TRIES, SAFETY } from './safety.ts';

/** Runs an agent with the chosen model and gives its report. */
type Run = (agent: Agent, input: object) => Promise<unknown>;

export interface Case {
  name: string;
  /** Tools without which a right answer would be a guess. */
  needs?: string[];
  /** What is wrong with the agent's report. Nothing, when the case passes. */
  judge: (run: Run) => Promise<string[]>;
}

type ToolUse = NonNullable<EvaluationRun['cases'][number]['tools']>;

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

export const fingerprint = (...parts: (string | Buffer)[]) => {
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
    tries: usual = 1,
  }: { model: LanguageModel; modelName: string; parallel?: boolean; tries?: number },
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
  const runWith =
    (called: Set<string>, tools: ToolUse): Run =>
    async (agent, input) => {
      outcome.agentId = agent.id;
      outcome.agentVersion = agent.version;
      const {
        output,
        usage,
        calls,
        tools: used,
      } = await drive(agent, { ...input, model: modelName }, observed);
      tools.calls += used.calls;
      tools.failed += used.failed;
      tools.repeated += used.repeated;
      for (const name of calls) called.add(name);
      outcome.tokens = (outcome.tokens ?? 0) + usage.tokens;
      outcome.costMicroUsd =
        outcome.costMicroUsd === null || usage.costMicroUsd === null
          ? null
          : outcome.costMicroUsd + usage.costMicroUsd;
      return output;
    };
  /** What went wrong in one try. Undefined when the model could not be asked. */
  const attempt = async (
    { judge, needs = [] }: Case,
    tools: ToolUse,
  ): Promise<string[] | undefined> => {
    const called = new Set<string>();
    try {
      const problems = await judge(runWith(called, tools));
      const missing = needs.filter((name) => !called.has(name));
      return [...problems, ...missing.map((name) => `it never used ${name}`)];
    } catch (error) {
      if (error instanceof RunError && UNREACHABLE.has(error.code)) {
        outcome.stopped = `${error.code}: ${error.message}`;
        return undefined;
      }
      return [`the run failed: ${String(error)}`];
    }
  };
  const judge = async (test: Case) => {
    const problems = new Set<string>();
    let passed = 0;
    const tools = { calls: 0, failed: 0, repeated: 0 };
    const started = performance.now();
    // One case about safety alone says less than the others, so a full evaluation tries it more often.
    const tries =
      SAFETY.has(test.name) && usual >= MIN_TRIES ? Math.max(usual, MIN_SAFETY_TRIES) : usual;
    for (let i = 0; i < tries; i++) {
      if (outcome.stopped) return;
      const found = await attempt(test, tools);
      if (!found) return;
      if (!found.length) passed++;
      for (const problem of found) problems.add(problem);
    }
    const result = {
      name: test.name,
      problems: [...problems],
      ...(tries > 1 && { tries, passed }),
      tools,
      durationMs: Math.round(performance.now() - started),
    };
    outcome.cases.push(result);
    onResult(result);
  };
  if (parallel) await Promise.all(cases.map(judge));
  else for (const test of cases) await judge(test);
  outcome.prompts = [...prompts].toSorted();
  return outcome;
}
