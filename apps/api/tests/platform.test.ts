import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerAccessControl } from '../src/common/access.ts';
import { startApp, WEB_ORIGIN, type TestApp } from './harness.ts';

const DOWN = '127.0.0.1:1';
let t: TestApp;
afterEach(() => t.stop());

/** Restarts the API with other settings, keeping the containers and their data. */
async function restart(env: Record<string, string>) {
  await t.stop();
  t = await startApp(env);
}

describe('HTTP foundation', () => {
  it('uses one error shape for every kind of failure', async () => {
    t = await startApp();
    const user = await t.createUser();
    const plainText = {
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: user.cookie, 'content-type': 'text/plain' },
      payload: '{"name":"csrf"}',
    } as const;
    const cases = [
      [await t.app.inject({ url: '/api/v1/nope' }), 404, 'NOT_FOUND'],
      [await t.app.inject({ url: '/api/v1/workspaces' }), 401, 'UNAUTHENTICATED'],
      [await user.call('GET', '/workspaces/not-a-uuid'), 404, 'NOT_FOUND'],
      [await user.call('POST', '/workspaces', { name: ' ' }), 400, 'VALIDATION_FAILED'],
      [await user.call('POST', '/workspaces', { name: 'x'.repeat(300_000) }), 400, 'BAD_REQUEST'],
      [await t.app.inject(plainText), 400, 'BAD_REQUEST'],
    ] as const;
    for (const [response, status, code] of cases) {
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({
        error: { code, requestId: response.headers['x-request-id'] },
      });
    }
  });

  it('hides internal error details', async () => {
    t = await startApp();
    const { cookie } = await t.createUser();
    await restart({ DATABASE_URL: `postgres://platform_app:pw@${DOWN}/secret-db` });
    const response = await t.app.inject({ url: '/api/v1/workspaces', headers: { cookie } });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ error: { message: 'Something went wrong' } });
    expect(response.body).not.toMatch(/secret-db|ECONNREFUSED|select/i);
  });

  it('allows only the web origin', async () => {
    t = await startApp();
    const allowed = async (origin: string) => {
      const headers = { origin, 'access-control-request-method': 'POST' };
      const r = await t.app.inject({ method: 'OPTIONS', url: '/api/v1/workspaces', headers });
      return r.headers['access-control-allow-origin'];
    };
    expect(await allowed(WEB_ORIGIN)).toBe(WEB_ORIGIN);
    expect(await allowed('https://evil.test')).not.toBe('https://evil.test');
  });

  it('refuses to register a route that does not declare its access', async () => {
    t = await startApp();
    const bare = Fastify();
    registerAccessControl(bare, {} as never, t.db);
    expect(() => bare.get('/oops', () => 'open')).toThrow('does not declare config.access');
    expect(() => bare.get('/oops', { config: { access: 'audit:read' } }, () => 'open')).toThrow(
      'no :workspaceId',
    );
  });

  it('documents every versioned route', async () => {
    t = await startApp();
    const spec = (await t.app.inject({ url: '/docs/json' })).json<{ paths: object }>();
    expect(Object.keys(spec.paths)).toHaveLength(31);
  });
});

describe('rate limits', () => {
  // Every test uses its own client address, so counters from other tests cannot interfere.
  const signIn = (remoteAddress: string, forwardedFor: string) =>
    t.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in/email',
      remoteAddress,
      headers: { origin: WEB_ORIGIN, 'x-forwarded-for': forwardedFor },
      // Another account each time, or the limit for one account would interfere.
      payload: { email: `${randomUUID()}@example.com`, password: 'wrong password' },
    });

  it('limits password guessing, and a spoofed forwarding header does not help', async () => {
    t = await startApp({ AUTH_RATE_LIMIT_PER_MINUTE: '3' });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await signIn('192.0.2.1', `203.0.113.${i}`)).statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });

  it('limits guesses for one account, from however many addresses they come', async () => {
    t = await startApp();
    const { email } = await t.createUser('target');
    const other = await t.createUser('other');
    const guess = (index: number, address = email) =>
      t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in/email',
        remoteAddress: `192.0.2.${100 + index}`,
        headers: { origin: WEB_ORIGIN },
        payload: { email: address, password: 'wrong password' },
      });
    // All at once, and in another spelling: neither gives more attempts.
    const all = await Promise.all(
      Array.from({ length: 14 }, (_, i) => guess(i, i % 2 ? email : email.toUpperCase())),
    );
    expect(all.map(({ statusCode }) => statusCode).sort()).toEqual([
      ...Array<number>(10).fill(401),
      ...Array<number>(4).fill(429),
    ]);
    // The right password does not help either, or the limit would say when a guess was right.
    expect((await t.signIn(email)).response.statusCode).toBe(429);
    expect((await t.signIn(other.email)).response.statusCode).toBe(200);
  });

  it('forgets wrong attempts after a right one', async () => {
    t = await startApp();
    const { email } = await t.createUser('clumsy');
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 8; i++) await t.signIn(email, 'wrong password');
      expect((await t.signIn(email)).response.statusCode).toBe(200);
    }
  });

  it('limits invitation mail more tightly than ordinary requests', async () => {
    t = await startApp();
    const owner = await t.createUser('owner');
    const id = await t.createWorkspace(owner);
    await restart({ AUTH_RATE_LIMIT_PER_MINUTE: '2' });
    const invite = async (n: number) => {
      const response = await t.app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${id}/invitations`,
        remoteAddress: '192.0.2.3',
        headers: { cookie: owner.cookie },
        payload: { email: `stranger${n}@example.com`, role: 'VIEWER' },
      });
      return response.statusCode;
    };
    expect([await invite(1), await invite(2), await invite(3)]).toEqual([201, 201, 429]);
  });

  it('separates clients behind a trusted proxy', async () => {
    t = await startApp({ AUTH_RATE_LIMIT_PER_MINUTE: '1', TRUSTED_PROXIES: '192.0.2.2' });
    expect((await signIn('192.0.2.2', '198.51.100.1')).statusCode).toBe(401);
    expect((await signIn('192.0.2.2', '198.51.100.2')).statusCode).toBe(401);
    expect((await signIn('192.0.2.2', '198.51.100.1')).statusCode).toBe(429);
  });
});

describe('without Redis', () => {
  const away = { REDIS_URL: `redis://${DOWN}` };

  it('stays live, and says that it is degraded', async () => {
    t = await startApp();
    const ready = async () => (await t.app.inject({ url: '/health/ready' })).json<object>();
    expect(await ready()).toEqual({ status: 'ok' });
    await restart(away);
    expect(await ready()).toEqual({ status: 'degraded' });
    expect((await t.app.inject({ url: '/health/live' })).statusCode).toBe(200);
  });

  it('serves ordinary requests quickly, and refuses sign-in', async () => {
    t = await startApp();
    const { cookie, email } = await t.createUser();
    await restart(away);
    const read = () => t.app.inject({ url: '/api/v1/workspaces', headers: { cookie } });
    // The first ones find out that Redis is away. The others do not wait for it.
    for (let i = 0; i < 3; i++) expect((await read()).statusCode).toBe(200);
    const started = performance.now();
    for (let i = 0; i < 10; i++) expect((await read()).statusCode).toBe(200);
    expect(performance.now() - started).toBeLessThan(1_000);
    const { response } = await t.signIn(email);
    expect(response.statusCode).toBe(503);
    expect(response.body).toContain('not possible right now');
  });

  it('still limits what sends mail, and allows no guess of a password', async () => {
    t = await startApp();
    const owner = await t.createUser();
    const id = await t.createWorkspace(owner);
    await restart({ ...away, AUTH_RATE_LIMIT_PER_MINUTE: '2' });
    const ask = async (method: 'POST' | 'DELETE', url: string, payload: object) =>
      (
        await t.app.inject({
          method,
          url: `/api/v1${url}`,
          headers: { cookie: owner.cookie },
          payload,
        })
      ).statusCode;
    const invite = (n: number) =>
      ask('POST', `/workspaces/${id}/invitations`, { email: `x${n}@example.com`, role: 'VIEWER' });
    expect([await invite(1), await invite(2), await invite(3)]).toEqual([201, 201, 429]);
    expect(await ask('DELETE', '/account', { password: 'a wrong password' })).toBe(503);
  });

  it('starts a run at once, although this process never used the queue before', async () => {
    t = await startApp();
    const owner = await t.createUser();
    const id = await t.createWorkspace(owner);
    await restart(away);
    const started = performance.now();
    const response = await t.app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${id}/executions`,
      headers: { cookie: owner.cookie },
      payload: { agentId: 'diagnostic', input: { scenario: 'ok' } },
    });
    expect(response.statusCode, response.body).toBe(201);
    // One second each for the limit, the queue and the open streams.
    expect(performance.now() - started).toBeLessThan(4_500);
  });
});
