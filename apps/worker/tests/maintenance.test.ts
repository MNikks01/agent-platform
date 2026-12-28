import { queueEmail, schema, withContext, writeAudit } from '@platform/database';
import { desc, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { sealAuditLogs } from '../src/audit.ts';
import { purgeExpired, sendDueEmails } from '../src/maintenance.ts';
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
  });
  const [seal] = await withContext(r.db, { workspaceId, userId }, (tx) =>
    tx.select().from(schema.auditSeal).orderBy(desc(schema.auditSeal.number)).limit(1),
  );
  expect(seal!.entries).toBeGreaterThan(0);
  log.info.mockClear();
  await sealAuditLogs(r.db, log);
  expect(log.info).not.toHaveBeenCalled();
});
