import type { ModelRequest } from '@platform/agent-runtime';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { ask } from './ask.ts';

const schema = z.object({ answer: z.array(z.string()).min(1, 'Must not be empty') });
const run = async (...answers: { object?: unknown; text?: string }[]) => {
  const requests: ModelRequest[] = [];
  const result = await ask(
    (request) => {
      requests.push(request);
      const { object, text = '' } = answers[requests.length - 1]!;
      return Promise.resolve({
        text,
        object,
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 0,
      });
    },
    { model: 'test/model', system: '', messages: [{ role: 'user', content: 'Question' }], schema },
  );
  return { result, requests };
};
const good = { object: { answer: ['yes'] } };

it('tells the model what was wrong before it tries again', async () => {
  const { result, requests } = await run({ text: '{"answer":[]}' }, good);
  expect(result).toEqual(good.object);
  expect(requests[0]!.messages).toHaveLength(1);
  expect(requests[1]!.messages).toMatchObject([
    { content: 'Question' },
    { role: 'assistant', content: '{"answer":[]}' },
    { role: 'user', content: expect.stringContaining('Must not be empty') as string },
  ]);
});

it('gives up after three tries, and does not pile up the failed ones', async () => {
  const { result, requests } = await run({}, { text: 'no JSON' }, { object: { nonsense: true } });
  expect(result).toBeUndefined();
  expect(requests.map(({ messages }) => messages.length)).toEqual([1, 3, 3]);
});
