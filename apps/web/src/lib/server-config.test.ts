import { afterEach, expect, it, vi } from 'vitest';
import { apiOrigin } from './server-config.ts';

afterEach(() => vi.unstubAllEnvs());

it('gives the origin of the API', () => {
  vi.stubEnv('API_ORIGIN', 'https://app.test/');
  expect(apiOrigin()).toBe('https://app.test');
});

it.each(['', 'app.test', 'app.test:443', 'htps://app.test'])('refuses "%s"', (value) => {
  vi.stubEnv('API_ORIGIN', value);
  expect(apiOrigin).toThrow();
});
