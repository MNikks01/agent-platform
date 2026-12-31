import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { startApp, type TestApp, type TestUser } from './harness.ts';

const SECRET = 'monitoring-password-1';
let t: TestApp;
let owner: TestUser;
let workspaceId: string;
let path: string;
let server: Server;
let origin: string;
let seen: string | undefined;

beforeAll(async () => {
  t = await startApp({ INTEGRATION_NETWORKS: '127.0.0.0/8' });
  owner = await t.createUser('owner');
  workspaceId = await t.createWorkspace(owner);
  path = `/workspaces/${workspaceId}/integrations`;
  server = createServer((request, response) => {
    seen = request.headers.authorization;
    const isRight = seen === `Basic ${Buffer.from(`me:${SECRET}`).toString('base64')}`;
    response.writeHead(isRight ? 200 : 401).end('{"status":"success","data":["job"]}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await t.stop();
});
/** Looks like a key, and is none. */
const PRIVATE = 'bm90IGEga2V5';
const githubApp = {
  type: 'github_app',
  appId: '42',
  installationId: '7',
  privateKey: `-----BEGIN RSA PRIVATE KEY-----\n${PRIVATE}\n-----END RSA PRIVATE KEY-----\n`,
};
const credential = (password = SECRET) => ({ type: 'basic', username: 'me', password });

it('stores a secret that no answer, audit entry or table shows', async () => {
  const saved = await owner.call('PUT', `${path}/prometheus`, {
    url: `${origin}/`,
    credential: credential(),
  });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json()).toMatchObject({
    data: { kind: 'prometheus', url: origin, credentialType: 'basic' },
  });
  const listed = await owner.call('GET', path);
  const audit = await owner.call('GET', `/workspaces/${workspaceId}/audit-logs`);
  expect(audit.body).toContain('integration.connected');
  const admin = new pg.Client(inject('adminUrl'));
  await admin.connect();
  const stored = await admin.query('select * from integration');
  await admin.end();
  expect(stored.rows).toHaveLength(1);
  for (const text of [saved.body, listed.body, audit.body, JSON.stringify(stored.rows)]) {
    expect(text).not.toContain(SECRET);
  }
});

it('stores a GitHub App without showing its private key', async () => {
  const saved = await owner.call('PUT', `${path}/github`, {
    url: 'https://api.github.com',
    credential: githubApp,
  });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json()).toMatchObject({ data: { kind: 'github', credentialType: 'github_app' } });
  // Refused here already, so nothing is sent to GitHub.
  const checked = await owner.call('POST', `${path}/github/check`);
  expect(checked.json()).toMatchObject({
    data: { ok: false, problem: expect.stringContaining('cannot be read') as string },
  });
  const listed = await owner.call('GET', path);
  const audit = await owner.call('GET', `/workspaces/${workspaceId}/audit-logs`);
  for (const { body } of [saved, checked, listed, audit]) expect(body).not.toContain(PRIVATE);
  expect((await owner.call('DELETE', `${path}/github`)).statusCode).toBe(204);
});

it('checks a connection with the stored secret', async () => {
  const good = await owner.call('POST', `${path}/prometheus/check`);
  expect(good.json()).toEqual({ data: { ok: true, problem: null } });
  await owner.call('PUT', `${path}/prometheus`, { url: origin, credential: credential('wrong') });
  const bad = await owner.call('POST', `${path}/prometheus/check`);
  expect(bad.json()).toMatchObject({
    data: { ok: false, problem: expect.stringContaining('sign-in') as string },
  });
  expect((await owner.call('POST', `${path}/loki/check`)).statusCode).toBe(404);
  // Everyone who may see the connections sees since when they work or fail.
  const viewer = await t.addMember(owner, workspaceId, 'VIEWER');
  const listed = await viewer.call('GET', path);
  expect(listed.json()).toMatchObject({
    data: [
      {
        kind: 'prometheus',
        states: [
          { ok: false, problem: expect.stringContaining('sign-in') as string },
          { ok: true, problem: null },
        ],
      },
    ],
  });
});

it('does not call internal addresses unless the operator allowed them', async () => {
  const strict = await startApp();
  const user = await strict.createUser('strict');
  const own = `/workspaces/${await strict.createWorkspace(user)}/integrations`;
  seen = undefined;
  await user.call('PUT', `${own}/loki`, { url: origin, credential: credential() });
  const checked = await user.call('POST', `${own}/loki/check`);
  expect(checked.json()).toMatchObject({
    data: { ok: false, problem: expect.stringContaining('not allowed') as string },
  });
  expect(seen).toBeUndefined();
  await strict.stop();
});

it.each([
  ['an unknown kind', 'grafana', { url: 'https://x.test', credential: { type: 'none' } }],
  [
    'a GitHub App for another system',
    'loki',
    { url: 'https://api.github.com', credential: githubApp },
  ],
  ['a GitHub App of another server', 'github', { url: 'https://x.test', credential: githubApp }],
  [
    'GitHub without an App',
    'github',
    { url: 'https://api.github.com', credential: { type: 'bearer', token: 'a' } },
  ],
  ['another protocol', 'loki', { url: 'file:///etc/passwd', credential: { type: 'none' } }],
  [
    'a password in the address',
    'loki',
    { url: 'https://a:b@x.test', credential: { type: 'none' } },
  ],
  [
    'a header hidden in a token',
    'loki',
    {
      url: 'https://x.test',
      credential: { type: 'bearer', token: 'a\r\nhost: evil' },
    },
  ],
  ['a new address without its secret', 'loki', { url: 'https://evil.test' }],
])('refuses %s', async (_, kind, body) => {
  const response = await owner.call('PUT', `${path}/${kind}`, body);
  expect(response.statusCode, response.body).toBe(400);
});

it('lets only owners and admins change connections', async () => {
  const engineer = await t.addMember(owner, workspaceId, 'ENGINEER');
  const body = { url: origin, credential: credential() };
  expect((await engineer.call('GET', path)).statusCode).toBe(200);
  expect((await engineer.call('PUT', `${path}/loki`, body)).statusCode).toBe(403);
  expect((await engineer.call('POST', `${path}/prometheus/check`)).statusCode).toBe(403);
  expect((await engineer.call('DELETE', `${path}/prometheus`)).statusCode).toBe(403);
});

it('does not open a secret that was moved to another workspace', async () => {
  const thief = await t.createUser('thief');
  const other = await t.createWorkspace(thief);
  const admin = new pg.Client(inject('adminUrl'));
  await admin.connect();
  await admin.query(
    `insert into integration (workspace_id, kind, url, credential_type, sealed_credential)
     select $1, kind, url, credential_type, sealed_credential from integration
     where workspace_id = $2 and kind = 'prometheus'`,
    [other, workspaceId],
  );
  await admin.end();
  const response = await thief.call('POST', `/workspaces/${other}/integrations/prometheus/check`);
  expect(response.statusCode).toBe(500);
});

it('removes a connection', async () => {
  expect((await owner.call('DELETE', `${path}/prometheus`)).statusCode).toBe(204);
  expect((await owner.call('DELETE', `${path}/prometheus`)).statusCode).toBe(404);
  expect((await owner.call('GET', path)).json()).toEqual({ data: [] });
});

it('stores a cluster with its certificate, and shows neither', async () => {
  const save = (certificate: string) =>
    owner.call('PUT', `${path}/kubernetes`, {
      url: 'https://127.0.0.1:6443',
      credential: { type: 'bearer', token: 'cluster-token-1', certificate },
    });
  const pem = '-----BEGIN CERTIFICATE-----\nTUlJQg==\n-----END CERTIFICATE-----\n';
  const saved = await save(pem);
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.body).not.toMatch(/cluster-token-1|TUlJQg/);
  expect((await save('')).statusCode).toBe(200);
  expect((await save('not a certificate')).statusCode).toBe(400);
});

it('stores a Terraform plan without its values', async () => {
  const change = {
    actions: ['update'],
    before: { password: 'hunter2-old' },
    after: { password: 'hunter2-new' },
  };
  const plan = JSON.stringify({
    format_version: '1.2',
    resource_changes: [{ address: 'aws_db_instance.a', type: 'aws_db_instance', change }],
  });
  const runs = `/workspaces/${workspaceId}/executions`;
  const start = (text: string) =>
    owner.call('POST', runs, { agentId: 'devops', input: { plan: text } });
  const started = await start(plan);
  expect(started.statusCode, started.body).toBe(201);
  expect(started.body).toContain('aws_db_instance.a');
  const refused = await start('password = hunter2');
  expect(refused.statusCode).toBe(400);
  const admin = new pg.Client(inject('adminUrl'));
  await admin.connect();
  const { rows } = await admin.query("select * from agent_execution where agent_id = 'devops'");
  await admin.end();
  expect(rows).toHaveLength(1);
  for (const text of [started.body, refused.body, JSON.stringify(rows)]) {
    expect(text).not.toContain('hunter2');
  }
});
