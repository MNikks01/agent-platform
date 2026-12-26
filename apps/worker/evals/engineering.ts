import { createEngineeringAgent } from '@platform/agents';
import {
  createDockerSandbox,
  drive,
  engineeringCases,
  scoreEngineering,
  seedRepositories,
} from '@platform/agents/evals';
import type { EngineeringReport } from '@platform/contracts';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { configuredProviders, createLanguageModel } from '../src/model.ts';

/**
 * `pnpm eval:engineering [--model provider/name]`. Calls a real model, so it needs a key and costs.
 * The repositories are our own and small, so they run in local containers, not in the paid sandbox.
 */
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
const { adapter } = createDockerSandbox(seedRepositories);
let cost = 0;
const results = await Promise.all(
  engineeringCases.map(async (test) => {
    const input = {
      repository: `https://github.com/${test.repository}`,
      task: test.task,
      model: values.model,
    };
    try {
      const { output, usage } = await drive(createEngineeringAgent(adapter), input, model);
      cost += usage.costMicroUsd;
      return await scoreEngineering(test, output as EngineeringReport, adapter);
    } catch (error) {
      return [`the run failed: ${String(error)}`];
    }
  }),
);
for (const [index, problems] of results.entries()) {
  print(`${problems.length ? 'FAIL' : 'ok  '} ${engineeringCases[index]!.name}`);
  for (const problem of problems) print(`       ${problem}`);
}
const passed = results.filter((problems) => problems.length === 0).length;
print(
  `${passed} of ${results.length} passed, about $${(cost / 1_000_000).toFixed(3)} with ${values.model}`,
);
process.exitCode = passed === results.length ? 0 : 1;
