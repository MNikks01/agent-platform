import { expect, it } from 'vitest';
import { modelPrices, priceOf, pricesAreOld } from './prices.ts';

it('knows no price for a model that nobody named, and never takes it for free', () => {
  for (const model of [
    'openai/gpt-x',
    'openrouter/some/model',
    'anthropic/claude-new',
    'toString',
  ]) {
    expect(priceOf(model, new Map())).toBeUndefined();
  }
});

it.each(['openai/x', 'openai/x=1', 'openai/x=-1:2', 'openai/x=free:free', 'x=1:2'])(
  'does not start with the price "%s"',
  (text) => {
    expect(modelPrices.safeParse(text).success).toBe(false);
  },
);

it('says when its prices are old', () => {
  expect(pricesAreOld(new Date('2027-01-15'))).toBe(false);
  expect(pricesAreOld(new Date('2027-07-15'))).toBe(true);
});
