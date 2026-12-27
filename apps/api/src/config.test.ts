import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const valid = {
  NODE_ENV: 'production',
  API_ORIGIN: 'https://api.example.com/',
  WEB_ORIGIN: 'https://app.example.com',
  DATABASE_URL: 'postgres://platform_app:pw@db/platform',
  REDIS_URL: 'rediss://cache:6379',
  AUTH_SECRET: 'k'.repeat(32),
  ENCRYPTION_KEYS: Buffer.alloc(32, 'k').toString('base64'),
  SMTP_URL: 'smtps://mail.example.com',
  MAIL_FROM: 'Platform <no-reply@example.com>',
};

describe('loadConfig', () => {
  it('applies defaults and normalises origins', () => {
    const config = loadConfig({ ...valid, TRUSTED_PROXIES: '10.0.0.0/8, 192.0.2.1' });
    expect(config.PORT).toBe(4000);
    expect(config.API_ORIGIN).toBe('https://api.example.com');
    expect(config.TRUSTED_PROXIES).toEqual(['10.0.0.0/8', '192.0.2.1']);
  });

  it.each([
    ['a missing secret', { AUTH_SECRET: undefined }, 'AUTH_SECRET'],
    ['a short encryption key', { ENCRYPTION_KEYS: 'aGVsbG8=' }, 'ENCRYPTION_KEYS'],
    [
      'the development encryption key',
      { ENCRYPTION_KEYS: 'ZGV2ZWxvcG1lbnQtb25seS1kby1ub3QtZGVwbG95ISE=' },
      'ENCRYPTION_KEYS',
    ],
    ['a network that is none', { INTEGRATION_NETWORKS: '10.0.0.0' }, 'INTEGRATION_NETWORKS'],
    ['a short secret', { AUTH_SECRET: 'hunter2' }, 'AUTH_SECRET'],
    [
      'the example secret in production',
      { AUTH_SECRET: 'development-only-'.repeat(3) },
      'AUTH_SECRET',
    ],
    ['plain http in production', { API_ORIGIN: 'http://api.example.com' }, 'API_ORIGIN'],
    ['a non-Postgres database', { DATABASE_URL: 'mysql://db/platform' }, 'DATABASE_URL'],
  ])('rejects %s', (_name, override, variable) => {
    expect(() => loadConfig({ ...valid, ...override })).toThrow(variable);
  });

  it('never echoes a rejected value', () => {
    expect(() => loadConfig({ ...valid, AUTH_SECRET: 'hunter2' })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining('hunter2') as string }),
    );
  });
});
