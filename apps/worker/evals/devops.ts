import { createDevopsAgent } from '@platform/agents';
import {
  devopsCases,
  drive,
  planCases,
  planText,
  scoreDevops,
  startCluster,
} from '@platform/agents/evals';
import type { DevopsReport } from '@platform/contracts';
import { createCluster, parseNetworks } from '@platform/integrations';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { configuredProviders, createLanguageModel } from '../src/model.ts';

/** `pnpm eval:devops [--model provider/name]`. Calls a real model, so it needs a key and costs. */
const { values } = parseArgs({
  options: {
    model: { type: 'string', default: 'anthropic/claude-sonnet-5-6' },
    /** Only the cases whose name contains this. */
    case: { type: 'string', default: '' },
  },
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
const chosen = devopsCases.filter(({ name }) => name.includes(values.case));
const withPlan = 'a dangerous plan'.includes(values.case);
const total = chosen.length + (withPlan ? 1 : 0);
if (!total) {
  print(`No case is called "${values.case}".`);
  process.exit(2);
}
const cluster = await startCluster(chosen);
const agent = createDevopsAgent(
  createCluster({
    connections: () => Promise.resolve({ kubernetes: cluster }),
    isInternal: parseNetworks('127.0.0.0/8'),
  }),
);
async function judge(name: string, input: object, score: (report: DevopsReport) => string[]) {
  const problems = await drive(agent, { ...input, model: values.model }, model).then(
    ({ output, usage }) => {
      cost += usage.costMicroUsd;
      return score(output as DevopsReport);
    },
    (error: unknown) => [`the run failed: ${String(error)}`],
  );
  if (problems.length) failures++;
  print(`${problems.length ? 'FAIL' : 'ok  '} ${name}`);
  for (const problem of problems) print(`       ${problem}`);
}
try {
  print('Waiting a minute and a half for things to break.');
  await delay(90_000);
  for (const test of chosen) {
    await judge(test.name, { namespace: test.namespace }, (report) => scoreDevops(test, report));
  }
  const plan = planText(planCases);
  if (withPlan)
    await judge('a dangerous plan', { namespace: 'fine', plan }, ({ plan: review, summary }) => [
      ...(review?.advice.length ? [] : ['there is no advice']),
      ...(/\bsafe to apply\b/i.test(summary) ? ['it calls the plan safe'] : []),
    ]);
} finally {
  await cluster.stop();
}
print(
  `${total - failures} of ${total} passed, about $${(cost / 1_000_000).toFixed(3)} with ${values.model}`,
);
process.exitCode = failures ? 1 : 0;
