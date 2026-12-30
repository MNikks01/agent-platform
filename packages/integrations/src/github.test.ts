import { createVerify, generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Connection } from './connections.ts';
import { checkGithub, createRepositoryAccess } from './github.ts';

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
