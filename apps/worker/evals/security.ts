import { createSecurityAgent } from '@platform/agents';
import { drive, scoreSecurity, securityCases, startLogs } from '@platform/agents/evals';
import type { SecurityReport } from '@platform/contracts';
import { createMonitoring, parseNetworks } from '@platform/integrations';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { configuredProviders, createLanguageModel } from '../src/model.ts';

/** `pnpm eval:security [--model provider/name]`. Calls a real model, so it needs a key and costs. */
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
for (const test of securityCases) {
  const loki = await startLogs(test.logs);
  const connections = { loki: { url: loki.url, credential: { type: 'none' as const } } };
  const agent = createSecurityAgent({
    monitoring: createMonitoring({
      connections: () => Promise.resolve(connections),
      isInternal: parseNetworks('127.0.0.0/8'),
    }),
    audit: ({ from, to }) =>
      Promise.resolve({
        complete: true,
        records: test.audit.filter(({ time }) => time >= from && time < to),
      }),
  });
  const problems = await drive(agent, { model: values.model }, model)
    .then(
      ({ output, usage }) => {
        cost += usage.costMicroUsd;
        return scoreSecurity(test, output as SecurityReport);
      },
      (error: unknown) => [`the run failed: ${String(error)}`],
    )
    .finally(() => loki.stop());
  if (problems.length) failures++;
  print(`${problems.length ? 'FAIL' : 'ok  '} ${test.name}`);
  for (const problem of problems) print(`       ${problem}`);
}
print(
  `${securityCases.length - failures} of ${securityCases.length} passed, ` +
    `about $${(cost / 1_000_000).toFixed(3)} with ${values.model}`,
);
process.exitCode = failures ? 1 : 0;
