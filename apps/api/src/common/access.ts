import { AppError, roleHasPermission, type Permission, type Role } from '@platform/contracts';
import { schema, sessionCounts, withContext, type Database } from '@platform/database';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Auth } from '../modules/auth.ts';

/** Who may call a route. A permission implies a session and membership of `:workspaceId`. */
export type Access = 'public' | 'session' | Permission;

export interface Actor {
  userId: string;
  email: string;
  sessionId: string;
}
export interface Tenant {
  workspaceId: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: Access;
  }
  interface FastifyRequest {
    actor: Actor | null;
    tenant: Tenant | null;
  }
}

export function actorOf(request: FastifyRequest): Actor {
  if (!request.actor) throw new Error('Route reads the actor but does not require a session');
  return request.actor;
}

/** The checked caller and workspace, in the shape `withContext` takes. */
export function tenantOf(request: FastifyRequest): Actor & Tenant {
  if (!request.tenant) throw new Error('Route reads the tenant but does not require a permission');
  return { ...actorOf(request), ...request.tenant };
}

export function registerAccessControl(app: FastifyInstance, auth: Auth, db: Database): void {
  app.decorateRequest('actor', null);
  app.decorateRequest('tenant', null);

  // A route that forgets to declare its access stops the process from starting.
  app.addHook('onRoute', (route) => {
    const access = route.config?.access;
    if (!access) throw new Error(`${route.url} does not declare config.access`);
    if (access !== 'public' && access !== 'session' && !route.url.includes('/:workspaceId')) {
      throw new Error(`${route.url} needs "${access}" but has no :workspaceId`);
    }
  });

  // preParsing runs after the rate limiter (onRequest) and before the body is read.
  app.addHook('preParsing', async (request, reply) => {
    const access = request.routeOptions.config.access;
    if (access === 'public') return;

    const { headers, response } = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      returnHeaders: true,
    });
    if (!response) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    // Better Auth extends active sessions; the browser must get the refreshed cookie.
    for (const cookie of headers.getSetCookie()) reply.header('set-cookie', cookie);
    const { user, session } = response;
    request.actor = { userId: user.id, email: user.email, sessionId: session.id };
    if (access === 'session') return;
    if (!access) throw new Error('Route has no access rule');

    const { workspaceId } = request.params as { workspaceId: string };
    const found = z.uuid().safeParse(workspaceId).success
      ? await findMembership(db, request.actor, workspaceId)
      : undefined;
    // 404, not 403: a non-member must not learn that the workspace exists.
    if (!found) throw new AppError('NOT_FOUND', 'Workspace not found');
    if (!found.counts) {
      throw new AppError(
        'UNAUTHENTICATED',
        'Your session in this workspace was ended. Sign in again',
      );
    }
    const { role } = found;
    if (!roleHasPermission(role, access)) {
      throw new AppError('FORBIDDEN', `Your role does not include ${access}`);
    }
    request.tenant = { workspaceId, role };
  });
}

/** Runs without a workspace context, so row-level security shows only the caller's memberships. */
async function findMembership(db: Database, { userId, sessionId }: Actor, workspaceId: string) {
  const { session, workspaceMember: m } = schema;
  const rows = await withContext(db, { userId }, (tx) =>
    tx
      .select({ role: m.role, counts: sessionCounts })
      .from(m)
      .innerJoin(session, eq(session.id, sessionId))
      .where(and(eq(m.workspaceId, workspaceId), eq(m.userId, userId))),
  );
  return rows[0];
}
