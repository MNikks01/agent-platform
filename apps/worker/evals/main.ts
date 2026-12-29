import { evaluationRun } from '@platform/contracts';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { loadConfig } from '../src/config.ts';
import { configuredProviders, createLanguageModel } from '../src/model.ts';
import { datasetOf, evaluate, type Case } from './evaluate.ts';

const RESULTS = new URL('../../../packages/agents/src/evaluation-results.json', import.meta.url);
const CASES = new URL('../../../packages/agents/evals/', import.meta.url);
const print = (line: string) => process.stdout.write(`${line}\n`);

/**
 * `pnpm eval:<agent> [--model provider/name] [--case text] [--tries 3]`. Calls a real model, so it needs a key
 * and may cost money. A complete evaluation is added to the results that the product shows; one with
 * `--case`, which runs only the cases whose name contains the text, is not.
 */
export async function main(
  all: readonly Case[],
  options: {
    parallel?: boolean;
    /** Starts what the chosen cases need, and returns how to stop it. */
    prepare?: (names: string[]) => Promise<() => Promise<unknown>>;
  } = {},
) {
  const { values } = parseArgs({
    options: {
      model: { type: 'string', default: 'anthropic/claude-sonnet-5-6' },
      case: { type: 'string', default: '' },
      // A model does not answer the same each time, so one try says little.
      tries: { type: 'string', default: '1' },
    },
  });
  const tries = z.coerce.number().int().min(1).max(10).parse(values.tries);
  const config = loadConfig(process.env);
  const providers = configuredProviders(config);
  if (!providers.has(values.model.split('/')[0]!)) {
    print(`No API key is set up for ${values.model}. Nothing was evaluated.`);
    process.exitCode = 2;
    return;
  }
  const cases = all.filter(({ name }) => name.includes(values.case));
  if (!cases.length) {
    print(`No case is called "${values.case}".`);
    process.exitCode = 2;
    return;
  }
  const { parallel = false, prepare } = options;
  const stop = await prepare?.(cases.map(({ name }) => name));
  try {
    const { stopped, ...outcome } = await evaluate(
      cases,
      {
        model: createLanguageModel(providers, config.MODEL_PRICES),
        modelName: values.model,
        parallel,
        tries,
      },
      ({ name, problems, passed }) => {
        const share = passed === undefined ? '' : `, ${passed} of ${tries} times`;
        print(`${problems.length ? 'FAIL' : 'ok  '} ${name}${share}`);
        for (const problem of problems) print(`       ${problem}`);
      },
    );
    const passed = outcome.cases.filter(({ problems }) => !problems.length).length;
    const { costMicroUsd } = outcome;
    const cost =
      costMicroUsd === null
        ? 'at an unknown cost'
        : `about $${(costMicroUsd / 1_000_000).toFixed(3)}`;
    print(
      `${passed} of ${cases.length} passed${tries > 1 ? ' every time' : ''}, ${cost} with ${values.model}`,
    );
    process.exitCode = passed === cases.length ? 0 : 1;
    if (stopped) {
      print(`Stopped early, so the result is not kept. ${stopped}`);
    } else if (cases.length === all.length) {
      const commit = execFileSync('git', ['describe', '--always', '--dirty', '--exclude=*'], {
        encoding: 'utf8',
      }).trim();
      const finishedAt = new Date().toISOString();
      const kept = z.array(evaluationRun).parse(JSON.parse(readFileSync(RESULTS, 'utf8')));
      const dataset = datasetOf(
        [new URL(`${outcome.agentId}/`, CASES), new URL('shared/', CASES)],
        [pathToFileURL(process.argv[1]!)],
      );
      kept.push(
        evaluationRun.parse({ ...outcome, dataset, model: values.model, finishedAt, commit }),
      );
      writeFileSync(RESULTS, `${JSON.stringify(kept, null, 2)}\n`);
      print('Added to packages/agents/src/evaluation-results.json. Commit it to show it.');
    }
  } finally {
    await stop?.();
  }
}
