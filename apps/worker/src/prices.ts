interface Price {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/**
 * US dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing on
 * 2026-12-26. Cache writes are the five-minute kind. A model that is missing has an unknown cost,
 * which is shown as unknown and never as zero.
 */
const PRICES: Record<string, Price & { over100k?: Price }> = {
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

export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/** `input` excludes cached tokens. Dollars per million tokens equal micro-dollars per token. */
export function costMicroUsd(model: string, tokens: Tokens): number | null {
  // OpenRouter marks the models it charges nothing for in their names.
  if (model.startsWith('openrouter/') && model.endsWith(':free')) return 0;
  // Its hosted models are free, with a limit of requests for each minute.
  if (model.startsWith('nvidia/')) return 0;
  const entry = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (!entry) return null;
  const prompt = tokens.input + tokens.cacheWrite + tokens.cacheRead;
  const price = prompt > 100_000 ? (entry.over100k ?? entry) : entry;
  return Math.round(
    tokens.input * price.input +
      tokens.cacheWrite * price.cacheWrite +
      tokens.cacheRead * price.cacheRead +
      tokens.output * price.output,
  );
}
