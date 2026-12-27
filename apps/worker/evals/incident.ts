import { createIncidentAgent } from '@platform/agents';
import { drive, incidentCases, scoreIncident, startSystems } from '@platform/agents/evals';
import type { IncidentReport } from '@platform/contracts';
import { createMonitoring, parseNetworks } from '@platform/integrations';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { configuredProviders, createLanguageModel } from '../src/model.ts';

/**
 * `pnpm eval:incident [--model provider/name]`. Calls a real model, so it needs a key and costs.
 * Each case gets its own Prometheus and Loki in local containers.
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
let failures = 0;
let cost = 0;
for (const test of incidentCases) {
  const systems = await startSystems(test);
  const connect = (url: string) => ({ url, credential: { type: 'none' as const } });
  const monitoring = createMonitoring({
    connections: () =>
      Promise.resolve({
        prometheus: connect(systems.prometheus),
        ...(systems.loki && { loki: connect(systems.loki) }),
      }),
    isInternal: parseNetworks('127.0.0.0/8'),
  });
  const input = { description: test.description, model: values.model };
  const problems = await drive(createIncidentAgent(monitoring), input, model)
    .then(
      ({ output, usage }) => {
        cost += usage.costMicroUsd;
        return scoreIncident(test, output as IncidentReport);
      },
      (error: unknown) => [`the run failed: ${String(error)}`],
    )
    .finally(() => systems.stop());
  if (problems.length) failures++;
  print(`${problems.length ? 'FAIL' : 'ok  '} ${test.name}`);
  for (const problem of problems) print(`       ${problem}`);
}
print(
  `${incidentCases.length - failures} of ${incidentCases.length} passed, ` +
    `about $${(cost / 1_000_000).toFixed(3)} with ${values.model}`,
);
process.exitCode = failures ? 1 : 0;
