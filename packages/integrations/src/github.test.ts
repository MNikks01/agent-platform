import { createVerify, generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Connection } from './connections.ts';
import { checkGithub, createRepositoryAccess, createRepositoryChanges } from './github.ts';

// A stand-in for GitHub. It checks the signature as GitHub does, and nothing here reaches the real one.

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const TOKEN = `ghs_${Buffer.from(publicKey).toString('hex').slice(100, 136)}`;

type Answer = [status: number, body?: unknown];
let server: Server;
let url: string;
let answers: Record<string, Answer>;
let seen: { call: string; authorization: string; body: string }[];
const isInternal = (address: string) => address === '127.0.0.1';
const signal = AbortSignal.timeout(30_000);

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      const call = `${request.method} ${request.url}`;
      seen.push({ call, authorization: request.headers.authorization ?? '', body });
      const [status, answer] = answers[call] ?? [500];
      response.writeHead(status).end(answer === undefined ? '' : JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const ISSUE = 'POST /app/installations/7/access_tokens';
const REVOKE = 'DELETE /installation/token';
beforeEach(() => {
  seen = [];
  answers = {
    [ISSUE]: [201, { token: TOKEN, repositories: [{ full_name: 'Me/private' }] }],
    [REVOKE]: [204],
  };
});

const github = (key = privateKey): Connection => ({
  url,
  credential: { type: 'github_app', appId: '42', installationId: '7', privateKey: key },
});
const readKey = (repository: string, connection = github()) =>
  createRepositoryAccess({
    connections: () => Promise.resolve({ github: connection }),
    isInternal,
  }).readKey(repository, { workspaceId: 'w', userId: 'u', signal });

it('asks for a key that only reads one repository, signed by the App, and can end it', async () => {
  const key = await readKey('https://github.com/me/private');
  expect(key?.token).toBe(TOKEN);
  expect(JSON.parse(seen[0]!.body)).toEqual({
    repositories: ['private'],
    permissions: { contents: 'read' },
  });
  const [head, claims, signature] = seen[0]!.authorization.replace('Bearer ', '').split('.');
  const isSigned = createVerify('RSA-SHA256')
    .update(`${head}.${claims}`)
    .verify(publicKey, Buffer.from(signature!, 'base64url'));
  expect(isSigned).toBe(true);
  const { iss, iat, exp } = JSON.parse(Buffer.from(claims!, 'base64url').toString()) as {
    iss: string;
    iat: number;
    exp: number;
  };
  expect(iss).toBe('42');
  expect(exp - iat).toBeLessThanOrEqual(600);

  await key!.revoke();
  expect(seen[1]).toMatchObject({ call: REVOKE, authorization: `Bearer ${TOKEN}` });
  // Nothing is lost if GitHub does not hear it: the key ends by itself.
  answers[REVOKE] = [500];
  await expect(key!.revoke()).resolves.toBeUndefined();
});

it('gives no key without a connection, or for a repository that it does not cover', async () => {
  const access = createRepositoryAccess({ connections: () => Promise.resolve({}), isInternal });
  const context = { workspaceId: 'w', userId: 'u', signal };
  expect(await access.readKey('https://github.com/me/private', context)).toBeNull();
  expect(seen).toEqual([]);
  answers[ISSUE] = [422, { message: 'There is at least one repository that does not exist' }];
  expect(await readKey('https://github.com/me/other')).toBeNull();
});

it('does not use a key for a repository of the same name with another owner', async () => {
  expect(await readKey('https://github.com/stranger/private')).toBeNull();
  expect(seen.map(({ call }) => call)).toEqual([ISSUE, REVOKE]);
});

it('says what is wrong, and never quotes a key', async () => {
  const cases: [Answer, string][] = [
    [[401, { message: TOKEN }], 'SIGN_IN_REJECTED'],
    [[404, { message: TOKEN }], 'NOT_INSTALLED'],
    [[422, { message: 'The permissions requested are not granted' }], 'NOT_PERMITTED'],
    [[503], 'SYSTEM_FAILED'],
    [[201, { token: 7 }], 'ANSWER_UNKNOWN'],
  ];
  for (const [answer, code] of cases) {
    answers[ISSUE] = answer;
    const error: unknown = await readKey('https://github.com/me/private').catch((e: unknown) => e);
    expect(error).toMatchObject({ code });
    expect(String(error)).not.toContain(TOKEN);
  }
  const broken = privateKey.replace(/^(.{40}).*$/m, '$1');
  const wrong = github(broken.replaceAll('\n', '').replace('KEY-----', 'KEY-----\n'));
  const error: unknown = await readKey('https://github.com/me/private', wrong).catch(
    (e: unknown) => e,
  );
  expect(error).toMatchObject({ code: 'KEY_UNREADABLE' });
});

it('checks the App and its installation without making a key', async () => {
  const check = () => checkGithub({ connection: github(), isInternal, signal });
  const INSTALLATION = 'GET /app/installations/7';
  answers[INSTALLATION] = [200, { suspended_at: null }];
  await expect(check()).resolves.toBeUndefined();
  answers[INSTALLATION] = [200, { suspended_at: '2026-12-30T00:00:00Z' }];
  await expect(check()).rejects.toMatchObject({ code: 'SUSPENDED' });
  answers[INSTALLATION] = [404];
  await expect(check()).rejects.toMatchObject({ code: 'NOT_INSTALLED' });
  expect(seen.every(({ call }) => call === INSTALLATION)).toBe(true);
});

it('does not reach an address that nobody allowed', async () => {
  const strict = { connection: github(), isInternal: () => false, signal };
  await expect(checkGithub(strict)).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' });
  expect(seen).toEqual([]);
});

const COMMIT = 'a'.repeat(40);
const PULLS = '/repos/me/private/pulls';
const REFS = '/repos/me/private/git';
const LOOK = `GET ${PULLS}?state=all&per_page=1&head=me%3Aagent-platform%2F1`;
const OPENED = { html_url: 'https://github.com/me/private/pull/5' };
const changes = () =>
  createRepositoryChanges({ connections: () => Promise.resolve({ github: github() }), isInternal });
const context = { workspaceId: 'w', userId: 'u', signal };
const propose = () =>
  changes().openPullRequest(
    {
      repository: 'https://github.com/me/private',
      commit: COMMIT,
      base: 'main',
      branch: 'agent-platform/1',
      title: 'Round up',
      body: 'Why',
      written: [{ path: 'a.js', contents: 'Yg==' }],
      deleted: ['b.js'],
    },
    context,
  );
const steps = () => seen.map(({ call }) => call).slice(1, -1);
const newBranch = (): Record<string, Answer> => ({
  [LOOK]: [200, []],
  [`POST ${REFS}/refs`]: [201, { object: { sha: COMMIT } }],
  'POST /graphql': [200, { data: { createCommitOnBranch: { commit: { oid: 'b' } } } }],
  [`POST ${PULLS}`]: [201, OPENED],
});

it('opens a pull request with one commit on a new branch, and ends its key', async () => {
  Object.assign(answers, newBranch());
  expect(await propose()).toEqual({ url: OPENED.html_url });
  expect(JSON.parse(seen[0]!.body)).toEqual({
    repositories: ['private'],
    permissions: { contents: 'write', pull_requests: 'write' },
  });
  expect(steps()).toEqual([LOOK, `POST ${REFS}/refs`, 'POST /graphql', `POST ${PULLS}`]);
  expect(seen.at(-1)!.call).toBe(REVOKE);
  expect(JSON.parse(seen[3]!.body)).toMatchObject({
    variables: {
      input: {
        branch: { repositoryNameWithOwner: 'me/private', branchName: 'agent-platform/1' },
        expectedHeadOid: COMMIT,
        fileChanges: {
          additions: [{ path: 'a.js', contents: 'Yg==' }],
          deletions: [{ path: 'b.js' }],
        },
      },
    },
  });
  expect(JSON.parse(seen[4]!.body)).toMatchObject({ base: 'main', head: 'agent-platform/1' });
});

it('goes on where an interrupted call stopped, and never opens a second one', async () => {
  Object.assign(answers, newBranch(), {
    [`POST ${REFS}/refs`]: [422, {}],
    [`GET ${REFS}/ref/heads/agent-platform/1`]: [200, { object: { sha: 'b' } }],
    [`GET ${REFS}/commits/b`]: [200, { parents: [{ sha: COMMIT }] }],
  });
  await propose();
  expect(steps()).not.toContain('POST /graphql');
  // Somebody else's work on that branch is left alone.
  answers[`GET ${REFS}/commits/b`] = [200, { parents: [{ sha: 'c' }] }];
  await expect(propose()).rejects.toMatchObject({ code: 'BRANCH_TAKEN' });

  answers[LOOK] = [200, [OPENED]];
  seen = [];
  expect(await propose()).toEqual({ url: OPENED.html_url });
  expect(steps()).toEqual([LOOK]);
});

it('says that a branch may be left over when GitHub refuses halfway', async () => {
  Object.assign(answers, newBranch(), { 'POST /graphql': [200, { errors: [{ message: TOKEN }] }] });
  const error: unknown = await propose().catch((e: unknown) => e);
  expect(String(error)).toContain('"agent-platform/1", which may be left over');
  expect(String(error)).not.toContain(TOKEN);
  expect(steps()).not.toContain(`POST ${PULLS}`);
  expect(seen.at(-1)!.call).toBe(REVOKE);
});

it('finds the branch to propose to, and needs the right to write', async () => {
  const find = (ref: string) => changes().findBase('https://github.com/me/private', ref, context);
  answers['GET /repos/me/private'] = [200, { default_branch: 'main' }];
  answers[`GET ${REFS}/ref/heads/next`] = [200, { object: { sha: 'b' } }];
  answers[`GET ${REFS}/ref/heads/v1`] = [404];
  expect(await find('HEAD')).toBe('main');
  expect(await find('next')).toBe('next');
  await expect(find('v1')).rejects.toMatchObject({ code: 'NOT_A_BRANCH' });
  answers[ISSUE] = [422, { message: 'The permissions requested are not granted' }];
  await expect(find('HEAD')).rejects.toThrow('contents: write and pull_requests: write');
  answers[ISSUE] = [422, { message: 'no such repository' }];
  await expect(find('HEAD')).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
});
