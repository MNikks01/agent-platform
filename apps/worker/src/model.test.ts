import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { configuredProviders, createLanguageModel } from './model.ts';
import { costMicroUsd, modelPrices, priceOf } from './prices.ts';

// The provider is a test double. No test here talks to a real model.

type Generate = NonNullable<
  Exclude<ConstructorParameters<typeof MockLanguageModelV4>[0], undefined>['doGenerate']
>;
type Result = Awaited<ReturnType<Extract<Generate, (...args: never[]) => unknown>>>;

const answer = (content: Result['content'], reason: 'stop' | 'tool-calls' = 'stop'): Result => ({
  content,
  finishReason: { unified: reason, raw: undefined },
  usage: {
    inputTokens: { total: 1_000, noCache: 700, cacheRead: 200, cacheWrite: 100 },
    outputTokens: { total: 50, text: 50, reasoning: undefined },
  },
  warnings: [],
});
const request = {
  model: 'anthropic/claude-sonnet-5-6',
  system: 'be brief',
  messages: [{ role: 'user' as const, content: 'PRIVATE PROMPT' }],
  maxOutputTokens: 100,
};
const setup = (doGenerate: () => Promise<Result>) => {
  const mock = new MockLanguageModelV4({ doGenerate });
  const model = createLanguageModel(new Map([['anthropic', () => mock]]));
  const run = (extra: object = {}, signal = new AbortController().signal) =>
    model.generate({ ...request, ...extra }, { signal, maxRetries: 0 });
  return { mock, run };
};

it('returns text, usage and cost', async () => {
  const { mock, run } = setup(async () => answer([{ type: 'text', text: 'hi' }]));
  // 700 × 2 + 100 × 2.5 + 200 × 0.1 + 50 × 10
  expect(await run()).toMatchObject({
    text: 'hi',
    inputTokens: 1_000,
    outputTokens: 50,
    costMicroUsd: 2_170,
  });
  expect(mock.doGenerateCalls[0]).toMatchObject({ maxOutputTokens: 100 });
});

it('hands tool calls back without running them', async () => {
  const { run } = setup(async () =>
    answer(
      [{ type: 'tool-call', toolCallId: 'c1', toolName: 'write', input: '{"path":"/etc"}' }],
      'tool-calls',
    ),
  );
  const tools = [{ name: 'write', description: 'w', input: z.object({ path: z.string() }) }];
  const { toolCalls } = await run({ tools });
  expect(toolCalls).toEqual([{ id: 'c1', name: 'write', input: { path: '/etc' } }]);
});

it('returns an object of the asked shape, and still counts an answer of another shape', async () => {
  const schema = z.object({ ok: z.boolean() });
  const good = setup(async () => answer([{ type: 'text', text: '{"ok":true}' }]));
  expect((await good.run({ schema })).object).toEqual({ ok: true });
  const bad = setup(async () => answer([{ type: 'text', text: 'no idea' }]));
  expect(await bad.run({ schema })).toMatchObject({ object: undefined, inputTokens: 1_000 });
});

it('explains failures without the prompt or the provider’s answer', async () => {
  const { run } = setup(() =>
    Promise.reject(
      new APICallError({
        message: 'PRIVATE PROMPT was bad',
        url: 'https://x.test',
        requestBodyValues: { prompt: 'PRIVATE PROMPT' },
        statusCode: 400,
      }),
    ),
  );
  const error = (await run().catch((e: unknown) => e)) as Error;
  expect(error).toMatchObject({ code: 'MODEL_FAILED' });
  expect(error.cause).toBeUndefined();
  expect(String(error)).toContain('400');
  expect(String(error)).not.toContain('PRIVATE');
});

it('says so when a provider has no key', async () => {
  const { run } = setup(async () => answer([]));
  await expect(run({ model: 'openai/anything' })).rejects.toMatchObject({
    code: 'MODEL_UNAVAILABLE',
  });
});

it('prices long prompts, free models and models from the configuration', () => {
  const tokens = { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 1_000 };
  const cost = (model: string, prices = '', extra = {}) => {
    const price = priceOf(model, modelPrices.parse(prices));
    return price && costMicroUsd(price, { ...tokens, ...extra });
  };
  expect(cost('anthropic/claude-haiku-5-5')).toBe(10_500);
  expect(cost('anthropic/claude-haiku-5-5', '', { cacheRead: 1 })).toBe(52_500);
  expect(cost('openrouter/some/model:free')).toBe(0);
  expect(cost('openrouter/some/model')).toBeUndefined();
  const configured = 'openai/any=1.25:10, openrouter/some/model=0:0';
  expect(cost('openai/any', configured)).toBe(135_000);
  expect(cost('openrouter/some/model', configured)).toBe(0);
  for (const wrong of ['openai/any', 'any=1:2', 'openai/any=1', 'openai/any=-1:2']) {
    expect(modelPrices.safeParse(wrong).success, wrong).toBe(false);
  }
});

it('does not call a model whose price is unknown', async () => {
  const doGenerate = vi.fn(async () => answer([]));
  const { run } = setup(doGenerate);
  await expect(run({ model: 'anthropic/unheard-of' })).rejects.toMatchObject({
    code: 'MODEL_PRICE_UNKNOWN',
  });
  expect(doGenerate).not.toHaveBeenCalled();
});

it.each([
  [400, '{"error":{"message":"Your credit balance is too low"}}', 'MODEL_NO_CREDIT'],
  [402, '{"error":{"type":"billing_error"}}', 'MODEL_NO_CREDIT'],
  [429, '{"error":{"code":"insufficient_quota"}}', 'MODEL_NO_CREDIT'],
  [401, '{"error":{"type":"authentication_error"}}', 'MODEL_KEY_REJECTED'],
  [429, '{"error":{"type":"rate_limit_error"}}', 'MODEL_FAILED'],
  [undefined, '', 'MODEL_NO_ANSWER'],
  [200, 'not JSON', 'MODEL_NO_ANSWER'],
])('says why the provider refused: %i %s', async (statusCode, responseBody, code) => {
  const { run } = setup(() =>
    Promise.reject(
      new APICallError({
        message: 'refused',
        url: 'https://x.test',
        requestBodyValues: {},
        ...(statusCode && { statusCode }),
        responseBody,
      }),
    ),
  );
  await expect(run()).rejects.toMatchObject({ code });
});

it.each([
  ['openrouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY', 'some/model:free', 0],
  ['nvidia', 'https://integrate.api.nvidia.com/v1', 'NVIDIA_API_KEY', 'some/model', 0],
  [
    'gemini',
    'https://generativelanguage.googleapis.com/v1beta/openai',
    'GEMINI_API_KEY',
    'some-model',
    11,
  ],
])('asks %s for the model behind its own name, with its key', async (name, base, key, id, cost) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({
      choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 1 },
    }),
  );
  vi.stubGlobal('fetch', fetch);
  try {
    const keys = {
      ANTHROPIC_API_KEY: undefined,
      OPENAI_API_KEY: undefined,
      OPENROUTER_API_KEY: undefined,
      NVIDIA_API_KEY: undefined,
      GEMINI_API_KEY: undefined,
      [key]: 'test-key',
    };
    const prices = modelPrices.parse('gemini/some-model=1:6');
    const model = createLanguageModel(configuredProviders(keys), prices);
    const result = await model.generate(
      { ...request, model: `${name}/${id}` },
      { signal: new AbortController().signal, maxRetries: 0 },
    );
    expect(result).toMatchObject({
      text: 'hi',
      inputTokens: 5,
      outputTokens: 1,
      costMicroUsd: cost,
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${base}/chat/completions`);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-key');
    expect(JSON.parse(init?.body as string)).toMatchObject({ model: id });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('estimates a call at the full price, and says when the price is not known', () => {
  const model = createLanguageModel(new Map());
  expect(model.estimate?.('anthropic/claude-sonnet-5-6', 1_000, 8_000)).toBe(82_000);
  expect(model.estimate?.('openai/unheard-of', 1_000, 8_000)).toBeNull();
});

it('waits for a provider that is busy, but not without end, and not for one without credit', async () => {
  const refuse = (responseBody: string) =>
    new APICallError({
      message: 'refused',
      url: 'https://x.test',
      requestBodyValues: {},
      statusCode: 429,
      responseBody,
      responseHeaders: { 'retry-after-ms': '1' },
    });
  const ask = (doGenerate: () => Promise<Result>) => {
    const mock = new MockLanguageModelV4({ doGenerate });
    const model = createLanguageModel(new Map([['anthropic', () => mock]]), undefined, [1, 1]);
    const signal = new AbortController().signal;
    return { mock, answered: model.generate(request, { signal, maxRetries: 1 }) };
  };

  let refusals = 3;
  const busy = ask(() =>
    refusals-- > 0
      ? Promise.reject(refuse('too many requests'))
      : Promise.resolve(answer([{ type: 'text', text: 'hi' }])),
  );
  expect(await busy.answered).toMatchObject({ text: 'hi' });
  expect(busy.mock.doGenerateCalls).toHaveLength(4);

  const always = ask(() => Promise.reject(refuse('too many requests')));
  await expect(always.answered).rejects.toMatchObject({ code: 'MODEL_FAILED' });
  expect(always.mock.doGenerateCalls).toHaveLength(6);

  const poor = ask(() => Promise.reject(refuse('{"error":{"code":"insufficient_quota"}}')));
  await expect(poor.answered).rejects.toMatchObject({ code: 'MODEL_NO_CREDIT' });
  expect(poor.mock.doGenerateCalls).toHaveLength(2);
});
