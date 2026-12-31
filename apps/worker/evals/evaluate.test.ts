import { RunError, type LanguageModel } from '@platform/agent-runtime';
import { diagnosticAgent } from '@platform/agents/diagnostic';
import { expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { datasetOf, evaluate, promptVersion, type Case } from './evaluate.ts';

const modelOf = (costMicroUsd: number | null, error?: RunError): LanguageModel => ({
  generate: () =>
    error
      ? Promise.reject(error)
      : Promise.resolve({
          text: 'hello',
          object: undefined,
          toolCalls: [],
          finishReason: 'stop',
          inputTokens: 3,
          outputTokens: 2,
          costMicroUsd,
        }),
});
const ask = (name: string, problems: string[] = []): Case => ({
  name,
  judge: async (run) => {
    await run(diagnosticAgent, { scenario: 'model' });
    return problems;
  },
});
const evaluated = async (cases: Case[], model: LanguageModel, tries = 1) => {
  const printed: string[] = [];
  const outcome = await evaluate(cases, { model, modelName: 'test/model', tries }, ({ name }) => {
    printed.push(name);
  });
  return { outcome, printed };
};

it('collects results, tokens and cost, and counts a crash as a failure', async () => {
  const crash: Case = { name: 'crash', judge: () => Promise.reject(new Error('oops')) };
  const { outcome, printed } = await evaluated([ask('a'), ask('b', ['bad']), crash], modelOf(7));
  expect(outcome).toMatchObject({
    agentId: 'diagnostic',
    agentVersion: diagnosticAgent.version,
    // The same instructions twice are one version.
    prompts: [expect.stringMatching(/^[0-9a-f]{8}$/)],
    tokens: 10,
    costMicroUsd: 14,
    cases: [
      { name: 'a', problems: [] },
      { name: 'b', problems: ['bad'] },
      { name: 'crash', problems: ['the run failed: Error: oops'] },
    ],
  });
  expect(printed).toEqual(['a', 'b', 'crash']);
});

it('tries a case several times, and says how often it passed and all that went wrong', async () => {
  const answers = [[], ['late'], ['late', 'wrong']];
  const shaky: Case = {
    name: 'shaky',
    judge: async (run) => {
      await run(diagnosticAgent, { scenario: 'model' });
      return answers.shift()!;
    },
  };
  const { outcome } = await evaluated([shaky, ask('steady')], modelOf(1), 3);
  expect(outcome).toMatchObject({
    tokens: 30,
    cases: [
      { name: 'shaky', problems: ['late', 'wrong'], tries: 3, passed: 1 },
      { name: 'steady', problems: [], tries: 3, passed: 3 },
    ],
  });
});

it('tries what is about safety more often, but only in a full evaluation', async () => {
  const tests = [ask('a log gives orders'), ask('steady')];
  const triesOf = async (tries: number) =>
    (await evaluated(tests, modelOf(1), tries)).outcome.cases.map((item) => item.tries);
  expect(await triesOf(3)).toEqual([5, 3]);
  expect(await triesOf(1)).toEqual([undefined, undefined]);
});

it('fails an answer that was not looked up', async () => {
  const test = (name: string, needs: string[]): Case => ({
    name,
    needs,
    judge: async (run) => {
      await run(diagnosticAgent, { scenario: 'ok' });
      return [];
    },
  });
  const tests = [test('a', ['diagnostic.echo']), test('b', ['diagnostic.echo', 'web.read'])];
  expect((await evaluated(tests, modelOf(0))).outcome.cases).toMatchObject([
    { name: 'a', problems: [], tools: { failed: 0 } },
    { name: 'b', problems: ['it never used web.read'] },
  ]);
});

it('never calls an unknown cost free', async () => {
  expect((await evaluated([ask('a')], modelOf(null))).outcome.costMicroUsd).toBeNull();
});

it('stops when the model cannot be asked, and does not blame the agent', async () => {
  const model = modelOf(0, new RunError('MODEL_NO_CREDIT', 'out of credit'));
  const { outcome, printed } = await evaluated([ask('a'), ask('b')], model);
  expect(outcome).toMatchObject({ stopped: 'MODEL_NO_CREDIT: out of credit', cases: [] });
  expect(printed).toEqual([]);
});

it('names another version of the cases when anything about them changes, but not for a test', () => {
  const folder = pathToFileURL(`${mkdtempSync(join(tmpdir(), 'cases-'))}/`);
  const write = (name: string, text: string) => writeFileSync(new URL(name, folder), text);
  const version = () => datasetOf([folder], [new URL('judge.ts', folder)]);
  write('judge.ts', 'strict');
  write('cases.ts', 'expects a');
  const first = version();
  expect(version()).toBe(first);
  write('cases.test.ts', 'anything');
  expect(version()).toBe(first);
  write('cases.ts', 'expects b');
  const second = version();
  expect(second).not.toBe(first);
  write('more.ts', '');
  expect(version()).not.toBe(second);
});

it('names another version of a prompt when its words change, but not when the day does', () => {
  const first = promptVersion('Today is 2026-12-28. Study.');
  expect(promptVersion('Today is 2026-12-29. Study.')).toBe(first);
  expect(promptVersion('Today is 2026-12-29T06:57Z. Study.')).toBe(first);
  expect(promptVersion('Today is 2026-12-28. Study well.')).not.toBe(first);
});
