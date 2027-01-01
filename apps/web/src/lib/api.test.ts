import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError, askAgain } from './api.ts';

afterEach(() => vi.unstubAllGlobals());

function answer(body: string, status: number) {
  vi.stubGlobal('document', { documentElement: { dataset: { apiOrigin: 'https://app.test' } } });
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, { status })));
}

it.each([
  // A host whose service sleeps answers for it with a page of its own.
  [502, 'NO_ANSWER'],
  // The pages of this app itself, when API_ORIGIN is wrong.
  [404, 'WRONG_ANSWER'],
  [200, 'WRONG_ANSWER'],
])('tells a server that starts from a wrong address (%i)', async (status, code) => {
  answer('<!DOCTYPE html><title>A page</title>', status);
  await expect(api('GET', '/workspaces')).rejects.toMatchObject({ status, code });
});

it('keeps the errors of the API', async () => {
  answer('{"error":{"code":"NOT_FOUND","message":"Route not found"}}', 404);
  await expect(api('GET', '/nothing')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
});

it.each([
  ['NO_ANSWER', 502, 5, true],
  ['NO_ANSWER', 502, 6, false],
  ['UNAVAILABLE', 503, 1, true],
  ['UNAVAILABLE', 503, 2, false],
  ['NOT_FOUND', 404, 0, false],
  ['WRONG_ANSWER', 200, 0, false],
])('asks again after %s (%i), failed before: %i -> %s', (code, status, count, expected) => {
  expect(askAgain(count, new ApiError(status, code, ''))).toBe(expected);
});
