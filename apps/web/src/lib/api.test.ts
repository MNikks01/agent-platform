import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError, askAgain } from './api.ts';

afterEach(() => vi.unstubAllGlobals());

function answer(body: string, status: number) {
  vi.stubGlobal('document', { documentElement: { dataset: { apiOrigin: 'https://app.test' } } });
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, { status })));
}

// A host whose service sleeps answers for it with a page of its own.
it.each([
  [502, 502],
  [200, 502],
])('treats a page in place of an answer (%i) as a server that is unwell', async (sent, status) => {
  answer('<!DOCTYPE html><title>502</title>', sent);
  await expect(api('GET', '/workspaces')).rejects.toMatchObject({ status, code: 'NO_ANSWER' });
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
])('asks again after %s (%i), failed before: %i -> %s', (code, status, count, expected) => {
  expect(askAgain(count, new ApiError(status, code, ''))).toBe(expected);
});
