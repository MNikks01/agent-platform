import { schema, type Database } from '@platform/database';
import { and, asc, eq, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Logger } from '@platform/observability';
import type { Mailer } from './mailer.ts';

const { emailOutbox, session, verification } = schema;

const MAX_ATTEMPTS = 8;

/** Sends every due email, one at a time. Safe to run in several workers at once. */
export async function sendDueEmails(
  db: Database,
  mailer: Mailer,
  log: Pick<Logger, 'warn' | 'error'>,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    const next = db
      .select({ id: emailOutbox.id })
      .from(emailOutbox)
      .where(and(isNull(emailOutbox.failedAt), lte(emailOutbox.nextAttemptAt, sql`now()`)))
      .orderBy(asc(emailOutbox.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    // Moving the next attempt forward before sending keeps other workers away from this one.
    const [email] = await db
      .update(emailOutbox)
      .set({
        attempts: sql`${emailOutbox.attempts} + 1`,
        nextAttemptAt: sql`now() + least(power(2, ${emailOutbox.attempts}), 60) * interval '1 minute'`,
      })
      .where(eq(emailOutbox.id, sql`(${next})`))
      .returning();
    if (!email) return;
    const { id, attempts } = email;
    try {
      await mailer.send({ to: email.recipient, subject: email.subject, text: email.body });
    } catch (err) {
      const giveUp = attempts >= MAX_ATTEMPTS;
      log[giveUp ? 'error' : 'warn']({ err, emailId: id, attempts, giveUp }, 'email not sent');
      const lastError = err instanceof Error ? err.message.slice(0, 500) : 'unknown';
      await db
        .update(emailOutbox)
        // The body can hold a one-time link, so it is not kept once nobody will send it.
        .set({ lastError, ...(giveUp && { failedAt: new Date(), body: '' }) })
        .where(eq(emailOutbox.id, id));
      continue;
    }
    await db.delete(emailOutbox).where(eq(emailOutbox.id, id));
  }
}

/** Entries of one workspace in one seal. The rest follows in the next round. */
const MAX_SEALED = 5_000;

/**
 * Seals new entries of the audit logs. The log lines are part of the protection: whoever changes the
 * database and computes every hash again does not change what was logged elsewhere.
 */
export async function sealAuditLogs(db: Database, log: Pick<Logger, 'info'>): Promise<void> {
  const { rows } = await db.execute<{ workspace: string; seal_number: number; seal_hash: string }>(
    sql`select * from seal_audit_log(${MAX_SEALED})`,
  );
  for (const { workspace, seal_number, seal_hash } of rows) {
    const fingerprint = `${seal_number}-${seal_hash}`;
    log.info({ workspaceId: workspace, fingerprint }, 'audit log sealed');
  }
}

/** Removes sessions and one-time tokens that no longer work, and old undeliverable mail. */
export async function purgeExpired(db: Database): Promise<void> {
  const now = new Date();
  await db.delete(session).where(lt(session.expiresAt, now));
  await db.delete(verification).where(lt(verification.expiresAt, now));
  await db
    .delete(emailOutbox)
    .where(
      and(
        isNotNull(emailOutbox.failedAt),
        lt(emailOutbox.failedAt, sql`now() - interval '30 days'`),
      ),
    );
}
