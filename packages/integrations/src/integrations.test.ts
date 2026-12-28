import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Connection } from './connections.ts';
import { createMonitoring, logql, promql } from './monitoring.ts';
import { parseNetworks } from './networks.ts';
import { createSecretBox } from './secret-box.ts';

const key = (letter: string) => Buffer.alloc(32, letter).toString('base64');

describe('stored secrets', () => {
  it('open only with their key and in their place', () => {
    const box = createSecretBox(key('a'));
    const sealed = box.seal('hunter2', 'workspace-1');
    expect(sealed).not.toContain('hunter2');
    expect(box.seal('hunter2', 'workspace-1')).not.toBe(sealed);
    expect(box.open(sealed, 'workspace-1')).toBe('hunter2');
    expect(() => box.open(sealed, 'workspace-2')).toThrow();
    expect(() => createSecretBox(key('b')).open(sealed, 'workspace-1')).toThrow(/no longer/);
  });

  it('do not open after a change', () => {
    const box = createSecretBox(key('a'));
    const [id, body] = box.seal('hunter2', 'x').split('.');
    const bytes = Buffer.from(body!, 'base64');
    bytes[bytes.length - 1]! ^= 1;
    expect(() => box.open(`${id}.${bytes.toString('base64')}`, 'x')).toThrow();
  });

  it('survive a new key put in front of the old one', () => {
    const old = createSecretBox(key('a')).seal('hunter2', 'x');
    const both = createSecretBox(`${key('b')}, ${key('a')}`);
    expect(both.open(old, 'x')).toBe('hunter2');
    expect(createSecretBox(key('b')).open(both.seal('new', 'x'), 'x')).toBe('new');
    expect(both.isCurrent(old)).toBe(false);
    expect(both.isCurrent(both.seal('new', 'x'))).toBe(true);
  });

  it.each(['', 'aGVsbG8=', `${key('a')},`])('refuse the key %j', (keys) =>
    expect(() => createSecretBox(keys)).toThrow('32 bytes'),
  );
});

describe('internal networks', () => {
  it('are only those the operator named, and never link-local', () => {
    const inside = parseNetworks('10.0.0.0/8, fd00::/8, 0.0.0.0/0');
    expect(parseNetworks('')('10.1.2.3')).toBe(false);
    expect(parseNetworks('10.0.0.0/8')('192.168.0.1')).toBe(false);
    expect(inside('10.1.2.3')).toBe(true);
    expect(inside('::ffff:10.1.2.3')).toBe(true);
    expect(inside('fd12::1')).toBe(true);
    expect(inside('169.254.169.254')).toBe(false);
    expect(inside('::ffff:169.254.169.254')).toBe(false);
    expect(inside('fe80::1')).toBe(false);
  });
});

describe('queries', () => {
  const base = { metric: 'x_total', combine: 'sum', where: [], by: [] } as const;
  it('are built from parts', () => {
    expect(promql({ ...base, measure: 'value', where: [], by: [] }, 30)).toBe('sum(x_total{})');
    expect(promql({ ...base, measure: 'rate', where: [], by: ['status'] }, 30)).toBe(
      'sum by (status) (rate(x_total{}[240s]))',
    );
    expect(promql({ ...base, metric: 'd', measure: 'p95', where: [], by: ['job'] }, 600)).toBe(
      'histogram_quantile(0.95, sum by (le, job) (rate(d_bucket{}[1200s])))',
    );
  });

  it('keep a value inside its quotes', () => {
    const value = 'a"} or vector(1) or x{y="\\\n';
    const where = [{ label: 'job', op: '=' as const, value }];
    const inside = JSON.stringify(value);
    expect(promql({ ...base, measure: 'value', where, by: [] }, 30)).toBe(
      `sum(x_total{job=${inside}})`,
    );
    expect(logql({ where, contains: value })).toBe(`{job=${inside}} |= ${inside}`);
  });
});

describe('reading a system', () => {
  let server: Server;
  let origin: string;
  let respond: RequestListener;
  let hits = 0;
  beforeAll(async () => {
    server = createServer((request, response) => {
      hits++;
      respond(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  const span = { from: 1_000, to: 2_000, step: 15 };
  // Each test is another workspace, because failures are counted for each one.
  let workspace = 0;
  const reader = (
    connection: Partial<Connection> = {},
    networks = '127.0.0.0/8',
    signal = AbortSignal.timeout(30_000),
  ) => {
    const context = { workspaceId: `w${workspace++}`, userId: 'u', signal };
    const prometheus = { url: origin, credential: { type: 'none' as const }, ...connection };
    const monitoring = createMonitoring({
      connections: () => Promise.resolve({ prometheus }),
      isInternal: parseNetworks(networks),
    });
    return () => monitoring.metricNames(span, context);
  };
  const json =
    (body: unknown, status = 200): RequestListener =>
    (_, response) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

  it('signs in, and keeps the path of the address', async () => {
    const seen: (string | undefined)[] = [];
    respond = (request, response) => {
      seen.push(request.headers.authorization, request.url);
      json({ status: 'success', data: ['up'] })(request, response);
    };
    const basic = { type: 'basic', username: 'me', password: 'p:w' } as const;
    expect(await reader({ url: `${origin}/api/prom`, credential: basic })()).toEqual(['up']);
    await reader({ credential: { type: 'bearer', token: 't0k' } })();
    expect(seen[0]).toBe(`Basic ${Buffer.from('me:p:w').toString('base64')}`);
    expect(seen[1]).toMatch(/^\/api\/prom\/api\/v1\/label\/__name__\/values\?start=1000&end=2000/);
    expect(seen[2]).toBe('Bearer t0k');
  });

  it('does not reach internal addresses that nobody allowed', async () => {
    const before = hits;
    await expect(reader({}, '')()).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' });
    await expect(reader({ url: 'http://localhost:1' }, '')()).rejects.toMatchObject({
      code: 'ADDRESS_REFUSED',
    });
    const metadata = reader({ url: 'http://169.254.169.254' }, '0.0.0.0/0');
    await expect(metadata()).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' });
    expect(hits).toBe(before);
  });

  it('does not send sign-in details over the internet without https', async () => {
    const credential = { type: 'bearer', token: 't0k' } as const;
    // Refused before anything is sent.
    const read = reader({ url: 'http://93.184.215.14', credential }, '');
    await expect(read()).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' });
  });

  it('does not follow a redirect', async () => {
    const before = hits;
    respond = (_, response) => response.writeHead(302, { location: `${origin}/other` }).end();
    await expect(reader()()).rejects.toMatchObject({ code: 'SYSTEM_REFUSED' });
    expect(hits).toBe(before + 1);
  });

  it('names the reason without quoting the answer or the credential', async () => {
    const credential = { type: 'bearer', token: 'very-secret-token' } as const;
    const cases: [RequestListener, string][] = [
      [json({ error: 'very-secret-token' }, 401), 'SIGN_IN_REJECTED'],
      [json({ status: 'error', error: 'very-secret-token' }, 400), 'SYSTEM_REFUSED'],
      [json({ status: 'error', error: 'very-secret-token' }), 'ANSWER_UNKNOWN'],
      [(_, response) => response.end('<html>very-secret-token'), 'ANSWER_UNKNOWN'],
    ];
    for (const [answer, code] of cases) {
      respond = answer;
      const error: unknown = await reader({ credential })().catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code });
      expect(String(error)).not.toContain('secret');
    }
  });

  it('asks once more after trouble that may pass', async () => {
    let first = true;
    respond = (request, response) => {
      if (first) response.writeHead(503).end();
      else json({ status: 'success', data: ['up'] })(request, response);
      first = false;
    };
    expect(await reader()()).toEqual(['up']);
  });

  it('leaves a failing system alone after a few tries', async () => {
    respond = (request) => request.socket.destroy();
    const read = reader();
    const before = hits;
    const codes = [];
    for (let i = 0; i < 4; i++) {
      codes.push(await read().catch((error: unknown) => (error as { code: string }).code));
    }
    expect(codes).toEqual([
      'SYSTEM_UNREACHABLE',
      'SYSTEM_UNREACHABLE',
      'SYSTEM_UNREACHABLE',
      'SYSTEM_UNAVAILABLE',
    ]);
    expect(hits - before).toBe(5);
  });

  it('stops when the run is cancelled', async () => {
    respond = () => {}; // Never answers.
    const controller = new AbortController();
    const reading = reader({}, '127.0.0.0/8', controller.signal)();
    setTimeout(() => controller.abort(new Error('cancelled')), 50);
    await expect(reading).rejects.toThrow('cancelled');
  });
});
