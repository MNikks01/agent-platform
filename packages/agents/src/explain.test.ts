import type { ModelRequest } from '@platform/agent-runtime';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { explain } from './explain.ts';

const schema = z.object({ causes: z.array(z.string()) });
const request: ModelRequest & { schema: typeof schema } = {
  model: 'test/model',
  system: '',
  messages: [],
  schema,
};
const run = async (...answers: unknown[]) => {
  let calls = 0;
  const result = await explain(
    () =>
      Promise.resolve({
        text: '',
        object: answers[calls++],
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 0,
      }),
    request,
    ({ causes }) => ['a', 'b'].filter((item) => !causes.includes(item)),
  );
  return { ...result, calls };
};
const both = { causes: ['a', 'b'] };
const one = { causes: ['a'] };

it('asks once when the answer is complete, and twice when it is not', async () => {
  expect(await run(both)).toEqual({ written: both, unexplained: [], calls: 1 });
  expect(await run(one, both)).toEqual({ written: both, unexplained: [], calls: 2 });
  expect(await run('nonsense', both)).toMatchObject({ written: both, calls: 2 });
});

it('never asks a third time, and tells what is missing', async () => {
  expect(await run(one, one)).toEqual({ written: one, unexplained: ['b'], calls: 2 });
  expect(await run(one, 'nonsense')).toMatchObject({ written: one, unexplained: ['b'] });
  await expect(run('nonsense', 'nonsense')).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
});
