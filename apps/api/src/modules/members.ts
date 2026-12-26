import {
  canManageRole,
  dataOf,
  member as memberSchema,
  memberParams,
  memberRoleInput,
  pageOf,
  pageQuery,
  workspaceParams,
  type Role,
} from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import { and, asc, count, eq, gt } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import { AppError } from '../common/errors.ts';
import { recordAudit } from './audit.ts';

const { user, workspace, workspaceMember } = schema;

const columns = {
  userId: workspaceMember.userId,
  name: user.name,
  email: user.email,
  role: workspaceMember.role,
  createdAt: workspaceMember.createdAt,
};
const present = <T extends { createdAt: Date }>(row: T) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

const isMember = (workspaceId: string, userId: string) =>
  and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId));

export async function roleOf(tx: Transaction, workspaceId: string, userId: string) {
  const rows = await tx
    .select({ role: workspaceMember.role })
    .from(workspaceMember)
    .where(isMember(workspaceId, userId));
  return rows[0]?.role;
}

/**
 * Serialises membership changes per workspace, then re-reads the actor's role under the lock.
 * The role checked at the start of the request may have been revoked since, and two owners
 * demoting each other at once must not leave the workspace without one.
 */
export async function lockMembership(
  tx: Transaction,
  tenant: { workspaceId: string; userId: string },
): Promise<Role> {
  await tx
    .select({ id: workspace.id })
    .from(workspace)
    .where(eq(workspace.id, tenant.workspaceId))
    .for('update');
  const role = await roleOf(tx, tenant.workspaceId, tenant.userId);
  if (!role) throw new AppError('NOT_FOUND', 'Workspace not found');
  return role;
}

/** Checks a change of `targetId` to `next` (null removes them) and returns their current role. */
async function authorizeChange(
  tx: Transaction,
  tenant: { workspaceId: string; userId: string },
  targetId: string,
  next: Role | null,
): Promise<Role> {
  const actorRole = await lockMembership(tx, tenant);
  const current = await roleOf(tx, tenant.workspaceId, targetId);
  if (!current) throw new AppError('NOT_FOUND', 'Member not found');
  const leaving = next === null && targetId === tenant.userId;
  if (
    !leaving &&
    !(canManageRole(actorRole, current) && canManageRole(actorRole, next ?? current))
  ) {
    throw new AppError('FORBIDDEN', 'Your role cannot make this change');
  }
  if (current === 'OWNER' && next !== 'OWNER') {
    const owners = await tx
      .select({ total: count() })
      .from(workspaceMember)
      .where(
        and(eq(workspaceMember.workspaceId, tenant.workspaceId), eq(workspaceMember.role, 'OWNER')),
      );
    if (owners[0]!.total <= 1)
      throw new AppError('CONFLICT', 'A workspace needs at least one owner');
  }
  return current;
}

export const memberRoutes =
  (db: Database): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/members',
      {
        config: { access: 'member:read' },
        schema: {
          tags: ['Members'],
          params: workspaceParams,
          querystring: pageQuery,
          response: { 200: pageOf(memberSchema) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { cursor, limit } = request.query;
        const rows = await withContext(db, tenant, (tx) =>
          tx
            .select(columns)
            .from(workspaceMember)
            .innerJoin(user, eq(user.id, workspaceMember.userId))
            .where(
              and(
                eq(workspaceMember.workspaceId, tenant.workspaceId),
                cursor ? gt(workspaceMember.userId, cursor) : undefined,
              ),
            )
            .orderBy(asc(workspaceMember.userId))
            .limit(limit + 1),
        );
        const page = rows.slice(0, limit);
        return {
          data: page.map(present),
          nextCursor: rows.length > limit ? (page.at(-1)?.userId ?? null) : null,
        };
      },
    );

    app.patch(
      '/workspaces/:workspaceId/members/:userId',
      {
        config: { access: 'member:manage' },
        schema: {
          tags: ['Members'],
          params: memberParams,
          body: memberRoleInput,
          response: { 200: dataOf(memberSchema) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { userId } = request.params;
        const { role } = request.body;
        const row = await withContext(db, tenant, async (tx) => {
          const previous = await authorizeChange(tx, tenant, userId, role);
          await tx
            .update(workspaceMember)
            .set({ role })
            .where(isMember(tenant.workspaceId, userId));
          await recordAudit(tx, request, {
            workspaceId: tenant.workspaceId,
            action: 'member.role_changed',
            target: ['user', userId],
            metadata: { from: previous, to: role },
          });
          const rows = await tx
            .select(columns)
            .from(workspaceMember)
            .innerJoin(user, eq(user.id, workspaceMember.userId))
            .where(isMember(tenant.workspaceId, userId));
          return rows[0]!;
        });
        return { data: present(row) };
      },
    );

    app.delete(
      '/workspaces/:workspaceId/members/:userId',
      {
        // Any member may leave; removing someone else is checked in authorizeChange.
        config: { access: 'member:read' },
        schema: {
          tags: ['Members'],
          description: 'Removes a member. Members of any role may remove themselves.',
          params: memberParams,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { userId } = request.params;
        await withContext(db, tenant, async (tx) => {
          const role = await authorizeChange(tx, tenant, userId, null);
          await tx.delete(workspaceMember).where(isMember(tenant.workspaceId, userId));
          await recordAudit(tx, request, {
            workspaceId: tenant.workspaceId,
            action: 'member.removed',
            target: ['user', userId],
            metadata: { role },
          });
        });
        return reply.status(204).send(null);
      },
    );
  };
