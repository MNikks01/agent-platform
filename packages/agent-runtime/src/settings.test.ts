import { expect, it } from 'vitest';
import { DEFAULT_LIMITS } from './agent.ts';
import { tighten } from './settings.ts';

it('makes limits tighter and never wider', () => {
  const none = { maxTokens: null, maxMinutes: null };
  expect(tighten(DEFAULT_LIMITS, undefined)).toEqual(DEFAULT_LIMITS);
  expect(tighten(DEFAULT_LIMITS, none)).toEqual(DEFAULT_LIMITS);
  expect(tighten(DEFAULT_LIMITS, { maxTokens: 5_000, maxMinutes: 1 })).toEqual({
    ...DEFAULT_LIMITS,
    maxTokens: 5_000,
    maxActiveMs: 60_000,
  });
  expect(tighten(DEFAULT_LIMITS, { maxTokens: 9e6, maxMinutes: 600 })).toEqual(DEFAULT_LIMITS);
});
