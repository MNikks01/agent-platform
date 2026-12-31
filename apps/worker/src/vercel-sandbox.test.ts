import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { INSTALL_HOSTS } from './install-hosts.ts';
import { createVercelSandbox } from './vercel-sandbox.ts';

/**
 * Plays Vercel's API as version 5.4 of its package speaks to it. That shows what we ask for, not that
 * the service does it: `tests/sandbox.test.ts` asks the real one, if there is a token.
 */
const token = randomUUID();
const signal = AbortSignal.timeout(30_000);
let calls: { method: string; path: string; query: URLSearchParams; body: unknown }[] = [];
let answers: Record<string, () => Response> = {};

const now = Date.now();
const session = {
  ...{ id: 'session-1', memory: 4096, vcpus: 2, region: 'iad1', timeout: 1, status: 'running' },
  ...{ requestedAt: now, createdAt: now, updatedAt: now, cwd: '/vercel' },
};
const sandbox = {
  ...{ name: 'box', persistent: false, createdAt: now, updatedAt: now },
  ...{ currentSessionId: session.id, status: 'running' },
};
const command = {
  ...{ id: 'cmd-1', name: 'bash', args: [], cwd: '/', sessionId: session.id, startedAt: now },
};
const both = () => Response.json({ sandbox, session, routes: [] });
const ran = (stdout: string, exitCode: number) => () =>
  new Response(
    [
      { command: { ...command, exitCode: null } },
      { stream: 'stdout', data: stdout },
      { command: { ...command, exitCode } },
    ]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(''),
    { headers: { 'content-type': 'application/x-ndjson' } },
  );
const failed = (status: number) => () =>
  Response.json({ error: { code: 'no', message: 'no' } }, { status });

const CREATE = 'POST /v3/sandboxes';
const GET = 'GET /v2/sandboxes/box';
const RUN = 'POST /v2/sandboxes/sessions/session-1/cmd';
const POLICY = 'POST /v2/sandboxes/sessions/session-1/network-policy';
const WRITE = 'POST /v2/sandboxes/sessions/session-1/fs/write';
const DELETE = 'DELETE /v2/sandboxes/box';

const adapter = createVercelSandbox({
  token,
  teamId: 'team',
  projectId: 'project',
  fetch: async (input, init) => {
    const request = new Request(input, init);
    const { pathname: path, searchParams: query } = new URL(request.url);
    const text = await request.text();
    const json = text && request.headers.get('content-type')?.includes('json');
    calls.push({ method: request.method, path, query, body: json ? JSON.parse(text) : text });
    const answer = answers[`${request.method} ${path}`];
    if (!answer) throw new Error(`Unexpected call: ${request.method} ${path}`);
    return answer();
  },
});
const run = () => adapter.exec('box', 'true', { signal, timeoutMs: 1_000 });

beforeEach(() => {
  calls = [];
  answers = { [CREATE]: both, [GET]: both, [DELETE]: () => Response.json({ sandbox }) };
});

it('starts a machine that reaches only the code host and registries, and keeps nothing', async () => {
  expect(await adapter.create({ signal })).toBe('box');
  const body = calls[0]!.body as Record<string, unknown>;
  expect(body).toMatchObject({ projectId: 'project', persistent: false, timeout: 45 * 60_000 });
  expect(body.networkPolicy).toEqual({ allow: INSTALL_HOSTS });
  // Nothing of ours is given to the sandbox, and nobody outside can reach it.
  expect(body).not.toHaveProperty('env');
  expect(body.ports).toEqual([]);
  expect(JSON.stringify(body)).not.toContain(token);
});

it('cuts off the running machine itself', async () => {
  answers[POLICY] = () => Response.json({ session });
  await adapter.disconnect('box', { signal });
  expect(calls.at(-1)).toMatchObject({ body: { mode: 'deny-all' } });
});

it('does not take a refused cut-off for a done one', async () => {
  answers[POLICY] = failed(400);
  await expect(adapter.disconnect('box', { signal })).rejects.toThrow('400');
});

it('returns a failing script as a result', async () => {
  answers[RUN] = ran('two tests failed\n', 1);
  expect(await run()).toEqual({ exitCode: 1, stdout: 'two tests failed\n' });
  expect(calls.at(-1)!.body).toMatchObject({ command: 'bash', sudo: false, timeout: 1_000 });
});

it('writes into the home directory', async () => {
  answers[RUN] = ran('/home/somebody\n', 0);
  answers[WRITE] = () => Response.json({});
  await adapter.write('box', 'repo/a.txt', 'text', { signal });
  expect(calls.at(-1)!.path).toContain('/fs/write');
});

it('never starts an ended sandbox again', async () => {
  answers[RUN] = failed(410);
  await expect(run()).rejects.toMatchObject({ code: 'SANDBOX_GONE' });
  expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([GET, RUN]);
  expect(calls[0]!.query.get('resume')).toBe('false');
});

it.each([
  [401, 'SANDBOX_KEY_REJECTED'],
  [403, 'SANDBOX_KEY_REJECTED'],
  [404, 'SANDBOX_KEY_REJECTED'],
  [402, 'SANDBOX_LIMIT'],
])('explains the answer %i to a new sandbox', async (code, expected) => {
  answers[CREATE] = failed(code);
  await expect(adapter.create({ signal })).rejects.toMatchObject({ code: expected });
});

it('removes a sandbox, also when it is already gone', async () => {
  await adapter.destroy('box');
  expect(calls.at(-1)!.method).toBe('DELETE');
  answers[GET] = failed(404);
  await expect(adapter.destroy('box')).resolves.toBeUndefined();
  answers[GET] = failed(403);
  await expect(adapter.destroy('box')).rejects.toMatchObject({ code: 'SANDBOX_KEY_REJECTED' });
});
