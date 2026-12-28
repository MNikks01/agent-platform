import type { LanguageModel } from '@platform/agent-runtime';
import { createAgents } from '@platform/agents';
import { createResearchAgent } from '@platform/agents/deep-research';
import { caseAdapters, researchCases } from '@platform/agents/evals/deep-research';
import type { ResearchReport } from '@platform/contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startRuntime, type Runtime } from './harness.ts';

let r: Runtime;
beforeAll(async () => void (r = await startRuntime(3)));
afterAll(() => r.stop());

it('saves each step of a research run and stores its report', async () => {
  const test = researchCases.find(({ name }) => name.includes('dead link'))!;
  const agent = createResearchAgent(caseAdapters(test));
  const quote = 'The Merrow lighthouse was built by Dunmore and Sons between 1871 and 1874.';
  const answers = [
    { queries: ['merrow lighthouse builder', 'dunmore and sons'] },
    { claims: [{ statement: quote, quote }] },
    { unsupported: [], same: [], conflicts: [], followUpQueries: [], unanswered: [] },
    { answer: [{ text: 'Dunmore and Sons.', claims: ['c1'] }], sections: [] },
  ];
  const model: LanguageModel = {
    generate: () =>
      Promise.resolve({
        text: '',
        object: answers.shift(),
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 100,
        outputTokens: 20,
        costMicroUsd: 7,
      }),
  };
  const worker = r.worker([agent], model);
  const { run, calls } = await r.waitFor(
    await r.start(agent, { question: test.question }),
    'COMPLETED',
  );
  expect(run.tokensUsed).toBe(480);
  expect((run.output as ResearchReport).answer).toEqual([
    { text: 'Dunmore and Sons.', claims: ['c1'] },
  ]);
  // Calls made at the same time are recorded in either order.
  expect(calls.map(({ target, status }) => `${target}: ${status}`).sort()).toEqual([
    'Which company built the Merrow lighthouse?: SUCCEEDED',
    'dunmore and sons: SUCCEEDED',
    'https://coast.test/merrow: SUCCEEDED',
    'https://merrow-light.example/history: FAILED',
    'merrow lighthouse builder: SUCCEEDED',
  ]);
  await worker.stop();
});

it('stops before any model call when no search service is set up', async () => {
  const agent = createAgents().get('deep-research')!;
  // This worker has no model either: reaching one would fail with another code.
  r.worker([agent]);
  const id = await r.start(agent, { question: 'Who built the Merrow lighthouse?' });
  const { run } = await r.waitFor(id, 'FAILED');
  expect(run.error).toMatchObject({ code: 'NOT_CONFIGURED' });
  expect(run.tokensUsed).toBe(0);
});
