import type { Database, Transaction } from './client.ts';
import { emailOutbox } from './schema.ts';

/** The worker sends it, retrying while the mail server is down. A crash can send it twice. */
export async function queueEmail(
  db: Database | Transaction,
  email: { to: string; subject: string; text: string },
): Promise<void> {
  await db
    .insert(emailOutbox)
    .values({ recipient: email.to, subject: email.subject, body: email.text });
}
