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

it('wants all three settings of Vercel Sandbox, and only one sandbox service', () => {
  const vercel = {
    VERCEL_SANDBOX_TOKEN: 'made-up',
    VERCEL_SANDBOX_TEAM_ID: 'team',
    VERCEL_SANDBOX_PROJECT_ID: 'project',
  };
  expect(loadConfig({ ...env, ...vercel, E2B_API_KEY: '' })).toMatchObject(vercel);
  expect(() => loadConfig({ ...env, VERCEL_SANDBOX_TOKEN: 'made-up' })).toThrow(
    /VERCEL_SANDBOX_TEAM_ID.*\n.*VERCEL_SANDBOX_PROJECT_ID/,
  );
  expect(() => loadConfig({ ...env, ...vercel, E2B_API_KEY: 'made-up' })).toThrow('E2B_API_KEY');
});
