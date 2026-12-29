import { generateKeyPairSync } from 'node:crypto';
import { expect, it } from 'vitest';
import { archiveSettings, loadSignerConfig } from './signer-config.ts';

const env = { DATABASE_URL: 'postgres://localhost/x' };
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
  expect(loadSignerConfig(env).AUDIT_SIGNING_KEY).toBeUndefined();
  expect(loadSignerConfig({ ...env, AUDIT_SIGNING_KEY: '' }).AUDIT_SIGNING_KEY).toBeUndefined();
  expect(loadSignerConfig(archived).AUDIT_SIGNING_KEY?.asymmetricKeyType).toBe('ed25519');
  const other = generateKeyPairSync('x25519').privateKey.export(der).toString('base64');
  for (const AUDIT_SIGNING_KEY of ['nonsense', other]) {
    let message = '';
    try {
      loadSignerConfig({ ...env, AUDIT_SIGNING_KEY });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('AUDIT_SIGNING_KEY');
    expect(message).not.toContain(AUDIT_SIGNING_KEY);
  }
});

it('refuses half a setup for copies of the audit log, and one without encryption', () => {
  expect(archiveSettings(loadSignerConfig(env))).toBeUndefined();
  const required = loadSignerConfig({ ...env, AUDIT_ARCHIVE: 'required' });
  expect(() => archiveSettings(required)).toThrow('AUDIT_ARCHIVE=off');
  expect(archiveSettings(loadSignerConfig(archived))).toMatchObject({
    days: 365,
    region: 'us-east-1',
  });
  for (const missing of [
    'AUDIT_SIGNING_KEY',
    'AUDIT_ARCHIVE_URL',
    'AUDIT_ARCHIVE_ACCESS_KEY_ID',
    'AUDIT_ARCHIVE_SECRET_ACCESS_KEY',
  ]) {
    const config = loadSignerConfig({ ...archived, [missing]: '' });
    expect(() => archiveSettings(config), missing).toThrow('Copies of the audit log need');
  }
  const plain = { ...archived, AUDIT_ARCHIVE_URL: 'http://audit.example.com' };
  expect(() => loadSignerConfig(plain)).toThrow('https://');
});
