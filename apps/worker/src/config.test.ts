import { expect, it } from 'vitest';
import { chooseAgents, loadConfig } from './config.ts';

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

it('does not even read the key that signs the audit log', () => {
  const names = Object.keys(
    loadConfig({ ...env, AUDIT_SIGNING_KEY: 'made-up', AUDIT_ARCHIVE_URL: 'x' }),
  );
  expect(names.filter((name) => name.startsWith('AUDIT'))).toEqual([]);
});
