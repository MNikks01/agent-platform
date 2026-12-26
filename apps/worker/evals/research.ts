import { createResearchAgent } from '@platform/agents';
import { caseAdapters, drive, researchCases, score } from '@platform/agents/evals';
import type { ResearchReport } from '@platform/contracts';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { configuredProviders, createLanguageModel } from '../src/model.ts';

/** `pnpm eval:research [--model provider/name]`. Calls a real model, so it needs a key and costs. */
const { values } = parseArgs({
  options: { model: { type: 'string', default: 'anthropic/claude-sonnet-5-6' } },
});
const print = (line: string) => process.stdout.write(`${line}\n`);
const providers = configuredProviders(loadConfig(process.env));
if (!providers.has(values.model.split('/')[0]!)) {
  print(`No API key is set up for ${values.model}. Nothing was evaluated.`);
  process.exit(2);
}
const model = createLanguageModel(providers);
let failures = 0;
let cost = 0;
for (const test of researchCases) {
  const agent = createResearchAgent(caseAdapters(test));
  const input = { question: test.question, model: values.model };
  const problems = await drive(agent, input, model).then(
    ({ output, usage }) => {
      cost += usage.costMicroUsd;
      return score(test, output as ResearchReport);
    },
    (error: unknown) => [`the run failed: ${String(error)}`],
  );
  if (problems.length) failures++;
  print(`${problems.length ? 'FAIL' : 'ok  '} ${test.name}`);
  for (const problem of problems) print(`       ${problem}`);
}
print(
  `${researchCases.length - failures} of ${researchCases.length} passed, ` +
    `about $${(cost / 1_000_000).toFixed(3)} with ${values.model}`,
);
process.exitCode = failures ? 1 : 0;
