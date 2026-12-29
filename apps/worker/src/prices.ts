import { z } from 'zod';

interface Price {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}
export type ModelPrice = Price & { over100k?: Price };

/** When somebody last compared the prices below with those of the provider. */
const CHECKED = new Date('2026-12-26');
const OLD_DAYS = 180;

/** Prices change, and a budget is only as right as they are. The operator hears it when the worker starts. */
export const pricesAreOld = (now = new Date()) =>
  now.getTime() - CHECKED.getTime() > OLD_DAYS * 86_400_000;

/**
 * US dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing. Cache
 * writes are the five-minute kind. A model that is missing is not called, because no limit in dollars could
 * stop it. `MODEL_PRICES` adds more.
 */
const PRICES: Record<string, ModelPrice> = {
  'anthropic/claude-fable-5-2': { input: 8, cacheWrite: 10, cacheRead: 0.2, output: 40 },
  'anthropic/claude-opus-5-6': { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  'anthropic/claude-sonnet-5-6': { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  'anthropic/claude-haiku-5-5': {
    input: 0.1,
    cacheWrite: 0.125,
    cacheRead: 0.01,
    output: 0.5,
    over100k: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 },
  },
};

const FREE: ModelPrice = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

/** `provider/model=input:output`, separated by commas, in dollars per million tokens. */
export const modelPrices = z
  .string()
  .default('')
  .transform((text, context) => {
    const prices = new Map<string, ModelPrice>();
    for (const entry of text.split(',').flatMap((part) => part.trim() || [])) {
      const [, model, input, output] =
        /^([^\s=/]+\/[^\s=]+)=(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(entry) ?? [];
      if (!model) {
        context.addIssue({
          code: 'custom',
          message: 'must look like openai/some-model=1.25:10, separated by commas',
        });
        return z.NEVER;
      }
      // Without better knowledge, cached tokens cost as much as others.
      const each = Number(input);
      prices.set(model, { input: each, cacheWrite: each, cacheRead: each, output: Number(output) });
    }
    return prices;
  });

export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export function priceOf(
  model: string,
  configured: ReadonlyMap<string, ModelPrice>,
): ModelPrice | undefined {
  const own = configured.get(model);
  if (own) return own;
  // OpenRouter marks the models it charges nothing for in their names.
  if (model.startsWith('openrouter/') && model.endsWith(':free')) return FREE;
  // Its hosted models are free, with a limit of requests for each minute.
  if (model.startsWith('nvidia/')) return FREE;
  return Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
}

/** `input` excludes cached tokens. Dollars per million tokens equal micro-dollars per token. */
export function costMicroUsd(entry: ModelPrice, tokens: Tokens): number {
  const prompt = tokens.input + tokens.cacheWrite + tokens.cacheRead;
  const price = prompt > 100_000 ? (entry.over100k ?? entry) : entry;
  return Math.round(
    tokens.input * price.input +
      tokens.cacheWrite * price.cacheWrite +
      tokens.cacheRead * price.cacheRead +
      tokens.output * price.output,
  );
}
