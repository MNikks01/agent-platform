import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLocalCounter } from './limits.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('counts each key for one window', () => {
  const count = createLocalCounter();
  expect(count('a', 1_000)).toEqual({ current: 1, ttl: 1_000 });
  vi.advanceTimersByTime(400);
  expect(count('a', 1_000)).toEqual({ current: 2, ttl: 600 });
  expect(count('b', 1_000)).toEqual({ current: 1, ttl: 1_000 });
  vi.advanceTimersByTime(600);
  expect(count('a', 1_000)).toEqual({ current: 1, ttl: 1_000 });
});

it('keeps a bounded number of keys', () => {
  const count = createLocalCounter(2);
  for (const key of ['a', 'b', 'c']) count(key, 1_000);
  expect(count('c', 1_000).current).toBe(2);
  expect(count('a', 1_000).current).toBe(1);
});
