import { diagnosticAgent } from '@platform/agents/diagnostic';
import { createDatabase, queueEmail, schema, withContext, writeAudit } from '@platform/database';
import { createSecretBox, loadConnections, saveConnection } from '@platform/integrations';
import { desc, eq, isNull, sql } from 'drizzle-orm';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { resealConnections } from '../../../packages/integrations/src/reseal.ts';
import { sealAuditLogs } from '../src/audit.ts';
import { checkConnections } from '../src/connections.ts';
import { purgeExpired, purgeExpiredRuns, sendDueEmails } from '../src/maintenance.ts';
import { startRuntime, type Runtime } from './harness.ts';

const { emailOutbox, session, verification } = schema;
const quiet = { warn: vi.fn(), error: vi.fn() };
const running = new AbortController().signal;

let r: Runtime;
beforeAll(async () => void (r = await startRuntime(2)));
afterAll(() => r.stop());

const email = (to: string) => ({ to, subject: 's', text: 'secret link' });
const row = async (to: string) =>
  (await r.db.select().from(emailOutbox).where(eq(emailOutbox.recipient, to)))[0];
const mailer = {
  async send(message: { to: string }) {
    if (r.mail.failing) throw new Error('SMTP down');
    r.sent.push({ subject: '', text: '', ...message });
  },
};

it('sends each email once with several workers, then deletes it', async () => {
  for (let i = 0; i < 20; i++) await queueEmail(r.db, email(`many-${i}@example.com`));
  await Promise.all([1, 2, 3].map(() => sendDueEmails(r.db, mailer, quiet, running)));
  expect(new Set(r.sent.map((message) => message.to)).size).toBe(20);
  expect(r.sent).toHaveLength(20);
  expect(await r.db.select().from(emailOutbox)).toEqual([]);
});

it('retries later while the mail server is down, then gives up and forgets the text', async () => {
  const to = 'later@example.com';
  await queueEmail(r.db, email(to));
  r.mail.failing = true;
  await sendDueEmails(r.db, mailer, quiet, running);
  expect(await row(to)).toMatchObject({ attempts: 1, lastError: 'SMTP down', failedAt: null });
  expect((await row(to))!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000);

  await r.db.update(emailOutbox).set({ attempts: 7, nextAttemptAt: new Date(0) });
  await sendDueEmails(r.db, mailer, quiet, running);
  expect(await row(to)).toMatchObject({ attempts: 8, body: '' });
  expect((await row(to))!.failedAt).toBeInstanceOf(Date);
  expect(quiet.error).toHaveBeenCalledOnce();
  r.mail.failing = false;
  await sendDueEmails(r.db, mailer, quiet, running);
  expect(await row(to)).toMatchObject({ attempts: 8 });
});

it('removes expired sessions, tokens and old failed mail, and nothing else', async () => {
  const past = new Date(Date.now() - 1_000);
  const future = new Date(Date.now() + 60_000);
  for (const [name, expiresAt] of [
    ['old', past],
    ['new', future],
  ] as const) {
    await r.db.insert(session).values({ userId: r.owner.userId, token: name, expiresAt });
    await r.db.insert(verification).values({ identifier: name, value: 'v', expiresAt });
  }
  await r.db.insert(emailOutbox).values({
    recipient: 'ancient@example.com',
    subject: 's',
    body: '',
    failedAt: sql`now() - interval '31 days'`,
  });
  await purgeExpired(r.db);
  expect((await r.db.select().from(session)).map((s) => s.token)).toEqual(['new']);
  expect((await r.db.select().from(verification)).map((v) => v.identifier)).toEqual(['new']);
  expect(await row('ancient@example.com')).toBeUndefined();
  expect(await row('later@example.com')).toBeDefined();
});

it('seals new audit entries and logs the fingerprint, which nobody can change there', async () => {
  const { workspaceId, userId } = r.owner;
  await withContext(r.db, { workspaceId, userId }, (tx) =>
    writeAudit(tx, {
      workspaceId,
      actorUserId: userId,
      action: 'workspace.updated',
      target: ['workspace', workspaceId],
      requestId: 'test',
    }),
  );
  const log = { info: vi.fn() };
  await vi.waitFor(async () => {
    await sealAuditLogs(r.db, log);
    const [open] = await withContext(r.db, { workspaceId, userId }, (tx) =>
      tx.select().from(schema.auditLog).where(isNull(schema.auditLog.seal)).limit(1),
    );
    expect(open).toBeUndefined();
  }, 20_000);
  const [seal] = await withContext(r.db, { workspaceId, userId }, (tx) =>
    tx.select().from(schema.auditSeal).orderBy(desc(schema.auditSeal.number)).limit(1),
  );
  expect(seal!.entries).toBeGreaterThan(0);
  log.info.mockClear();
  await sealAuditLogs(r.db, log);
  expect(log.info).not.toHaveBeenCalled();
});

it('erases old runs with all they recorded, only where a workspace wants that', async () => {
  const worker = r.worker([diagnosticAgent]);
  const start = () => r.start(diagnosticAgent, { scenario: 'ok' });
  const ids = await Promise.all(Array.from({ length: 7 }, start));
  const [old, child, fresh, asking, outlasting, open, waiting] = ids as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  await Promise.all(ids.map((id) => r.waitFor(id, 'COMPLETED')));
  await worker.stop();
  const admin = new pg.Client(r.adminUrl);
  await admin.connect();
  try {
    const age = (days: number, ...runs: string[]) =>
      admin.query(
        `update agent_execution set finished_at = now() - make_interval(days => $1) where id = any ($2)`,
        [days, runs],
      );
    const ask = (parent: string, of: string) =>
      admin.query('update agent_execution set parent_execution_id = $1 where id = $2', [
        parent,
        of,
      ]);
    // A finished run cannot be changed, not even by the owner of the database, unless its rules are off.
    await admin.query('set session_replication_role = replica');
    await age(41, old, child, asking, open);
    await age(39, outlasting);
    await ask(old, child);
    await ask(asking, outlasting);
    await ask(open, waiting);
    await admin.query('update agent_execution set finished_at = null where id = $1', [waiting]);
    await admin.query('set session_replication_role = origin');

    const log = { info: vi.fn() };
    const purge = () => purgeExpiredRuns(r.db, log, running);
    const left = async () =>
      (await admin.query<{ id: string }>('select id from agent_execution')).rows.map(
        ({ id }) => id,
      );
    await purge();
    expect((await left()).toSorted()).toEqual(ids.toSorted());

    await admin.query(
      `insert into feedback (workspace_id, execution_id, user_id, agent_id, agent_version, helpful, problems, comment)
       select workspace_id, id, initiated_by, agent_id, agent_version, true, '{}', '' from agent_execution where id = any ($1)`,
      [[old, fresh]],
    );
    await admin.query('update workspace set run_retention_days = 40');
    await purge();
    expect((await left()).toSorted()).toEqual(
      [fresh, asking, outlasting, open, waiting].toSorted(),
    );
    expect(log.info).toHaveBeenCalledExactlyOnceWith(
      { workspaceId: r.owner.workspaceId, runs: 2 },
      'expired runs erased',
    );
    for (const table of [
      'feedback',
      'execution_event',
      'tool_execution',
      'usage_record',
      'approval',
    ]) {
      const { rowCount } = await admin.query(
        `select 1 from ${table} where execution_id = any ($1)`,
        [[old, child]],
      );
      expect(rowCount, table).toBe(0);
    }
    await expect(admin.query('update workspace set run_retention_days = 30')).rejects.toThrow(
      'workspace_retention_covers_a_month',
    );
    // The application itself still cannot.
    await expect(
      withContext(r.db, r.owner, (tx) => tx.delete(schema.agentExecution)),
    ).rejects.toThrow();
  } finally {
    await admin.end();
  }
});

it('encrypts all connections with a new key, so that the old one can go', async () => {
  const { workspaceId } = r.owner;
  const key = (letter: string) => Buffer.alloc(32, letter).toString('base64');
  const credential = { type: 'bearer' as const, token: ['made', 'up'].join('-') };
  const save = (letter: string, kind: 'prometheus' | 'loki') =>
    withContext(r.db, r.owner, (tx) =>
      saveConnection(tx, createSecretBox(key(letter)), workspaceId, kind, {
        url: `https://${kind}.example.com`,
        credential,
      }),
    );
  await save('a', 'prometheus');
  await save('x', 'loki');
  const owner = createDatabase({ url: r.adminUrl, maxConnections: 1, onIdleError: () => {} });
  try {
    const box = createSecretBox(`${key('b')},${key('a')}`);
    // One was sealed with a key that nobody has any more.
    const lost = { total: 2, resealed: 1, failed: [{ workspaceId, kind: 'loki' }] };
    expect(await resealConnections(owner.db, box)).toEqual(lost);
    await save('a', 'loki');
    expect(await resealConnections(owner.db, box)).toEqual({ total: 2, resealed: 1, failed: [] });
    expect(await resealConnections(owner.db, box)).toEqual({ total: 2, resealed: 0, failed: [] });
  } finally {
    await owner.close();
  }
  const opened = await withContext(r.db, r.owner, (tx) =>
    loadConnections(tx, createSecretBox(key('b')), workspaceId),
  );
  expect(opened).toMatchObject({ prometheus: { credential }, loki: { credential } });
});

it('keeps since when each connection works or fails, and drops answers about old details', async () => {
  let status = 200;
  let calls = 0;
  let meanwhile = () => Promise.resolve();
  const server = createServer((_request, response) => {
    calls += 1;
    void meanwhile().then(() =>
      response.writeHead(status).end('{"status":"success","data":["job"]}'),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const box = createSecretBox(Buffer.alloc(32, 7).toString('base64'));
  const { integration, integrationState } = schema;
  const tenant = <T>(work: Parameters<typeof withContext<T>>[2]) =>
    withContext(r.db, r.owner, work);
  const save = () =>
    tenant(async (tx) => {
      await saveConnection(tx, box, r.owner.workspaceId, 'loki', {
        url,
        credential: { type: 'none' },
      });
    });
  const states = () =>
    tenant((tx) => tx.select().from(integrationState).orderBy(desc(integrationState.id)));
  const log = { error: vi.fn() };
  const options = { box, isInternal: () => true, stop: running };
  const round = async () => {
    await tenant((tx) => tx.update(integration).set({ nextCheckAt: new Date(0) }));
    // Two workers at once ask only one question.
    await Promise.all([1, 2].map(() => checkConnections(r.db, options, log)));
  };
  try {
    await tenant((tx) => tx.delete(integration));
    await save();
    await round();
    expect(calls).toBe(1);
    expect(await states()).toMatchObject([{ kind: 'loki', ok: true, problem: null }]);
    // Not its turn yet.
    await checkConnections(r.db, options, log);
    expect(calls).toBe(1);

    const [first] = await states();
    await round();
    const [longer, ...none] = await states();
    expect(none).toEqual([]);
    expect(longer!.since).toEqual(first!.since);
    expect(longer!.checkedAt.getTime()).toBeGreaterThan(first!.checkedAt.getTime());

    status = 401;
    await round();
    await round();
    expect(await states()).toMatchObject([
      { ok: false, problem: 'Loki rejected the sign-in details' },
      { ok: true, problem: null },
    ]);

    // Saved again while the old details are being checked.
    status = 200;
    meanwhile = save;
    await round();
    expect(await states()).toHaveLength(2);
    meanwhile = () => Promise.resolve();

    // A worker that stops says nothing about the system.
    const stopping = new AbortController();
    meanwhile = async () => stopping.abort();
    await tenant((tx) => tx.update(integration).set({ nextCheckAt: new Date(0) }));
    await checkConnections(r.db, { ...options, stop: stopping.signal }, log);
    expect(await states()).toHaveLength(2);
    expect(log.error).not.toHaveBeenCalled();

    // A credential that no key opens is an error of ours, not a state of the system.
    meanwhile = () => Promise.resolve();
    await tenant((tx) => tx.update(integration).set({ sealedCredential: 'broken' }));
    await round();
    expect(log.error).toHaveBeenCalledOnce();
    expect(await states()).toHaveLength(2);

    await tenant((tx) => tx.delete(integration));
    expect(await states()).toEqual([]);
  } finally {
    server.close();
  }
});
