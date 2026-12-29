import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGuard } from './guard.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const never = () => new Promise<never>(() => {});
const broken = () => Promise.reject(new Error('refused'));

it('waits one second at most, and gives the answer when there is one', async () => {
  const guard = createGuard(vi.fn());
  expect(await guard(() => Promise.resolve('yes'))).toBe('yes');
  const late = expect(guard(never)).rejects.toThrow('in time');
  await vi.advanceTimersByTimeAsync(1_000);
  await late;
});

it('stops asking after three failures, and one call finds out when Redis is back', async () => {
  const onChange = vi.fn();
  const guard = createGuard(onChange);
  for (let i = 0; i < 3; i++) await expect(guard(broken)).rejects.toThrow('refused');
  expect(onChange.mock.calls).toEqual([[true, expect.any(Error)]]);

  const call = vi.fn(() => Promise.resolve('yes'));
  await expect(guard(call)).rejects.toThrow('a moment ago');
  expect(call).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(5_000);
  const first = expect(guard(never)).rejects.toThrow('in time');
  await expect(guard(call)).rejects.toThrow('a moment ago');
  await vi.advanceTimersByTimeAsync(1_000);
  await first;

  await vi.advanceTimersByTimeAsync(5_000);
  expect(await guard(call)).toBe('yes');
  expect(await guard(call)).toBe('yes');
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(onChange).toHaveBeenLastCalledWith(false);
});

it('forgets single failures', async () => {
  const guard = createGuard(vi.fn());
  for (let i = 0; i < 5; i++) {
    await expect(guard(broken)).rejects.toThrow('refused');
    expect(await guard(() => Promise.resolve(i))).toBe(i);
  }
});
