import { accountDeletion, accountDetail, AppError, dataOf } from '@platform/contracts';
import { schema, withContext, writeAccountEvent, type Database } from '@platform/database';
import { isAPIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import { and, desc, eq, gt, ne } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { actorOf } from '../common/access.ts';
import type { Config } from '../config.ts';
import { recordAudit } from './audit.ts';
import type { Auth } from './auth.ts';

const { account, emailOutbox, session, twoFactor, user, verification, workspaceMember } = schema;

/** The caller's own account. Identity tables have no row-level security, so every query names them. */
export const accountRoutes =
  (db: Database, auth: Auth, config: Config): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/account',
      {
        config: { access: 'session' },
        schema: { tags: ['Account'], response: { 200: dataOf(accountDetail) } },
      },
      async (request) => {
        const { userId, sessionId } = actorOf(request);
        const [person] = await db.select().from(user).where(eq(user.id, userId));
        const sessions = await db
          .select()
          .from(session)
          .where(and(eq(session.userId, userId), gt(session.expiresAt, new Date())))
          .orderBy(desc(session.updatedAt))
          .limit(100);
        const { name, email, twoFactorEnabled } = person!;
        return {
          data: {
            name,
            email,
            twoFactorEnabled,
            // Never the token: whoever reads it is halfway to the session.
            sessions: sessions.map(({ id, ipAddress, userAgent, createdAt }) => ({
              id,
              current: id === sessionId,
              ipAddress,
              userAgent,
              signedInAt: createdAt.toISOString(),
            })),
          },
        };
      },
    );

    app.delete(
      '/account',
      {
        config: {
          access: 'session',
          // It checks a password, so it stops when nobody can count the guesses.
          rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MINUTE, skipOnError: false },
        },
        schema: {
          tags: ['Account'],
          description:
            'Deletes the account. Runs and audit entries stay in their workspaces, under "Deleted person".',
          body: accountDeletion,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const { userId, email } = actorOf(request);
        try {
          await auth.api.verifyPassword({
            body: request.body,
            headers: fromNodeHeaders(request.headers),
          });
        } catch (error) {
          if (!isAPIError(error)) throw error;
          throw new AppError('FORBIDDEN', 'That is not your password');
        }
        const memberships = await withContext(db, { userId }, (tx) =>
          tx.select().from(workspaceMember).where(eq(workspaceMember.userId, userId)),
        );
        if (memberships.some(({ role }) => role === 'OWNER')) {
          throw new AppError(
            'CONFLICT',
            'You own a workspace. Delete it or hand it to someone else first',
          );
        }
        // One transaction for each workspace, since each has its own context. After a failure in
        // between, asking again carries on.
        for (const { workspaceId, role } of memberships) {
          await withContext(db, { userId, workspaceId }, async (tx) => {
            const isMine = and(
              eq(workspaceMember.workspaceId, workspaceId),
              eq(workspaceMember.userId, userId),
              ne(workspaceMember.role, 'OWNER'),
            );
            const left = await tx.delete(workspaceMember).where(isMine).returning();
            if (!left.length) throw new AppError('CONFLICT', 'Your role just changed. Try again');
            await recordAudit(tx, request, {
              workspaceId,
              action: 'member.removed',
              target: ['user', userId],
              metadata: { role },
            });
          });
        }
        await db.transaction(async (tx) => {
          await tx.delete(session).where(eq(session.userId, userId));
          await tx.delete(account).where(eq(account.userId, userId));
          await tx.delete(twoFactor).where(eq(twoFactor.userId, userId));
          await tx.delete(verification).where(eq(verification.value, userId));
          await tx.delete(emailOutbox).where(eq(emailOutbox.recipient, email));
          // The row stays, because runs and audit entries refer to it. Nothing in it names anyone.
          await tx
            .update(user)
            .set({
              name: 'Deleted person',
              email: `${userId}@deleted.invalid`,
              emailVerified: false,
              image: null,
              twoFactorEnabled: false,
            })
            .where(eq(user.id, userId));
          await writeAccountEvent(tx, {
            actorUserId: userId,
            action: 'account.deleted',
            target: ['user', userId],
            metadata: { ip: request.ip },
            requestId: request.id,
          });
        });
        return reply.status(204).send(null);
      },
    );

    app.delete(
      '/account/sessions/:sessionId',
      {
        config: { access: 'session' },
        schema: {
          tags: ['Account'],
          description: 'Signs one device out.',
          params: z.object({ sessionId: z.uuid() }),
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const { userId } = actorOf(request);
        const removed = await db
          .delete(session)
          .where(and(eq(session.id, request.params.sessionId), eq(session.userId, userId)))
          .returning({ id: session.id });
        if (!removed.length) throw new AppError('NOT_FOUND', 'Session not found');
        return reply.status(204).send(null);
      },
    );

    app.delete(
      '/account/sessions',
      {
        config: { access: 'session' },
        schema: {
          tags: ['Account'],
          description: 'Signs every device out except this one.',
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const { userId, sessionId } = actorOf(request);
        await db.delete(session).where(and(eq(session.userId, userId), ne(session.id, sessionId)));
        return reply.status(204).send(null);
      },
    );
  };
