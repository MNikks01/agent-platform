import { accountDetail, AppError, dataOf } from '@platform/contracts';
import { schema, type Database } from '@platform/database';
import { and, desc, eq, gt, ne } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { actorOf } from '../common/access.ts';

const { session, user } = schema;

/** The caller's own account. Identity tables have no row-level security, so every query names them. */
export const accountRoutes =
  (db: Database): FastifyPluginAsyncZod =>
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
