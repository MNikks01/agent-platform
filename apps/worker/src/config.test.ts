import { generateKeyPairSync } from 'node:crypto';
import { expect, it } from 'vitest';
import { archiveSettings, chooseAgents, loadConfig } from './config.ts';

const env = {
  DATABASE_URL: 'postgres://localhost/x',
  REDIS_URL: 'redis://localhost',
  SMTP_URL: 'smtp://localhost',
  MAIL_FROM: 'a@example.com',
  ENCRYPTION_KEYS: Buffer.alloc(32, 'k').toString('base64'),
};
const known = ['devops', 'deep-research'];
const chosen = (WORKER_AGENTS?: string) =>
  chooseAgents(loadConfig({ ...env, WORKER_AGENTS }).WORKER_AGENTS, known);

it('runs every agent unless told otherwise', () => {
  expect(chosen()).toEqual(known);
  expect(chosen('')).toEqual(known);
});

it('runs only the agents that are named, once each', () => {
  expect(chosen(' devops, devops,')).toEqual(['devops']);
});

it('refuses to start for an agent that does not exist', () => {
  expect(() => chosen('devops,devop')).toThrow('WORKER_AGENTS names no agent: devop.');
});

const der = { type: 'pkcs8', format: 'der' } as const;
const ed25519 = generateKeyPairSync('ed25519').privateKey.export(der).toString('base64');
const archived = {
  ...env,
  AUDIT_SIGNING_KEY: ed25519,
  AUDIT_ARCHIVE_URL: 'https://audit.s3.example.com',
  AUDIT_ARCHIVE_ACCESS_KEY_ID: 'id',
  AUDIT_ARCHIVE_SECRET_ACCESS_KEY: 'made-up',
};

it('signs audit logs only with an Ed25519 key, and does not repeat a wrong one', () => {
  expect(loadConfig(env).AUDIT_SIGNING_KEY).toBeUndefined();
  expect(loadConfig({ ...env, AUDIT_SIGNING_KEY: '' }).AUDIT_SIGNING_KEY).toBeUndefined();
  expect(loadConfig(archived).AUDIT_SIGNING_KEY?.asymmetricKeyType).toBe('ed25519');
  const other = generateKeyPairSync('x25519').privateKey.export(der).toString('base64');
  for (const AUDIT_SIGNING_KEY of ['nonsense', other]) {
    let message = '';
    try {
      loadConfig({ ...env, AUDIT_SIGNING_KEY });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('AUDIT_SIGNING_KEY');
    expect(message).not.toContain(AUDIT_SIGNING_KEY);
  }
});

it('refuses half a setup for copies of the audit log, and one without encryption', () => {
  expect(archiveSettings(loadConfig(env))).toBeUndefined();
  const required = loadConfig({ ...env, AUDIT_ARCHIVE: 'required' });
  expect(() => archiveSettings(required)).toThrow('AUDIT_ARCHIVE=off');
  expect(archiveSettings(loadConfig(archived))).toMatchObject({ days: 365, region: 'us-east-1' });
  for (const missing of [
    'AUDIT_SIGNING_KEY',
    'AUDIT_ARCHIVE_URL',
    'AUDIT_ARCHIVE_ACCESS_KEY_ID',
    'AUDIT_ARCHIVE_SECRET_ACCESS_KEY',
  ]) {
    const config = loadConfig({ ...archived, [missing]: '' });
    expect(() => archiveSettings(config), missing).toThrow('Copies of the audit log need');
  }
  const plain = { ...archived, AUDIT_ARCHIVE_URL: 'http://audit.example.com' };
  expect(() => loadConfig(plain)).toThrow('https://');
});
