import { schema, writeAccountEvent, type AccountAction, type Database } from '@platform/database';
import { eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';

const signedIn = z.object({ user: z.object({ id: z.uuid() }) });
const secondFactorAsked = z.object({ twoFactorRedirect: z.literal(true) });

/** One call to Better Auth, as seen from outside. */
export interface AuthCall {
  /** Without the base path. */
  path: string;
  email: string | undefined;
  /** Who was signed in before the call. */
  before: { id: string; twoFactorEnabled?: boolean | null | undefined } | undefined;
  ok: boolean;
  answer: unknown;
  ip: string;
  requestId: string;
}

/** These need to know who asked, or whether the second factor was on already. */
export const needsSession = (path: string) =>
  path.startsWith('/two-factor/') || path === '/change-password';

/**
 * Writes what happened to an account. A failure to write a success fails the call, so nobody gets a
 * session that is not in the log.
 */
export function createAccountLog(db: Database, log: FastifyBaseLogger) {
  const write = (
    action: AccountAction,
    userId: string,
    { ip, requestId }: Pick<AuthCall, 'ip' | 'requestId'>,
  ) =>
    db.transaction((tx) =>
      writeAccountEvent(tx, {
        actorUserId: userId,
        action,
        target: ['user', userId],
        metadata: { ip },
        requestId,
      }),
    );

  /** Not for addresses without an account: anyone could fill the log with them. */
  const writeFor = async (action: AccountAction, email: string | undefined, call: AuthCall) => {
    if (email === undefined) return;
    const [user] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()));
    if (user) await write(action, user.id, call);
  };

  return {
    write,
    async record(call: AuthCall): Promise<void> {
      const { path, before, ok, answer, email } = call;
      if (path === '/sign-in/email' && !ok) {
        // Not awaited: the time would tell whether the address has an account.
        writeFor('account.sign_in_failed', email, call).catch((err: unknown) => {
          log.error({ err }, 'a failed sign-in was not recorded');
        });
        return;
      }
      if (!ok) return;
      if (secondFactorAsked.safeParse(answer).success) {
        return writeFor('account.second_factor_asked', email, call);
      }
      if (path === '/two-factor/disable' && before) {
        return write('account.two_factor_disabled', before.id, call);
      }
      if (path === '/two-factor/generate-backup-codes' && before) {
        return write('account.recovery_codes_renewed', before.id, call);
      }
      if (path === '/change-password' && before) {
        return write('account.password_changed', before.id, call);
      }
      const person = signedIn.safeParse(answer).data?.user;
      if (path === '/sign-in/email' && person) return write('account.signed_in', person.id, call);
      if (path.startsWith('/two-factor/verify-') && person) {
        if (!before) return write('account.signed_in', person.id, call);
        if (!before.twoFactorEnabled) {
          return write('account.two_factor_enabled', person.id, call);
        }
      }
    },
  };
}
export type AccountLog = ReturnType<typeof createAccountLog>;
