import {
  AppError,
  dataOf,
  pageOf,
  pageQuery,
  workspace as workspaceSchema,
  workspaceDeletion,
  workspaceInput,
  workspaceParams,
  workspacePatch,
  type Role,
} from '@platform/contracts';
import { schema, withContext, writeAccountEvent, type Database } from '@platform/database';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { actorOf, tenantOf } from '../common/access.ts';
import { recordAudit } from './audit.ts';

const { user, workspace, workspaceMember } = schema;

const present = (row: typeof workspace.$inferSelect, role: Role) => ({
  id: row.id,
  name: row.name,
  role,
  allowSelfApproval: row.allowSelfApproval,
  approvalNeedsSecondFactor: row.approvalNeedsSecondFactor,
  monthlyBudgetUsd: row.monthlyBudgetUsd,
  runRetentionDays: row.runRetentionDays,
  createdAt: row.createdAt.toISOString(),
});

export const workspaceRoutes =
  (db: Database): FastifyPluginAsyncZod =>
  async (app) => {
    app.post(
      '/workspaces',
      {
        config: { access: 'session' },
        schema: {
          tags: ['Workspaces'],
          body: workspaceInput,
          response: { 201: dataOf(workspaceSchema) },
        },
      },
      async (request, reply) => {
        const { userId } = actorOf(request);
        // The id is chosen first because the insert policy only admits the context's workspace.
        const workspaceId = randomUUID();
        const row = await withContext(db, { userId, workspaceId }, async (tx) => {
          const rows = await tx
            .insert(workspace)
            .values({ id: workspaceId, name: request.body.name })
            .returning();
          await tx.insert(workspaceMember).values({ workspaceId, userId, role: 'OWNER' });
          await recordAudit(tx, request, {
            workspaceId,
            action: 'workspace.created',
            target: ['workspace', workspaceId],
          });
          return rows[0]!;
        });
        return reply.status(201).send({ data: present(row, 'OWNER') });
      },
    );

    app.get(
      '/workspaces',
      {
        config: { access: 'session' },
        schema: {
          tags: ['Workspaces'],
          querystring: pageQuery,
          response: { 200: pageOf(workspaceSchema) },
        },
      },
      async (request) => {
        const { userId } = actorOf(request);
        const { cursor, limit } = request.query;
        const rows = await withContext(db, { userId }, (tx) =>
          tx
            .select({ workspace, role: workspaceMember.role })
            .from(workspace)
            .innerJoin(workspaceMember, eq(workspaceMember.workspaceId, workspace.id))
            .where(
              and(
                eq(workspaceMember.userId, userId),
                cursor ? gt(workspace.id, cursor) : undefined,
              ),
            )
            .orderBy(asc(workspace.id))
            .limit(limit + 1),
        );
        const page = rows.slice(0, limit);
        return {
          data: page.map((row) => present(row.workspace, row.role)),
          nextCursor: rows.length > limit ? (page.at(-1)?.workspace.id ?? null) : null,
        };
      },
    );

    app.get(
      '/workspaces/:workspaceId',
      {
        config: { access: 'workspace:read' },
        schema: {
          tags: ['Workspaces'],
          params: workspaceParams,
          response: { 200: dataOf(workspaceSchema) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const rows = await withContext(db, tenant, (tx) =>
          tx.select().from(workspace).where(eq(workspace.id, tenant.workspaceId)),
        );
        return { data: present(rows[0]!, tenant.role) };
      },
    );

    app.delete(
      '/workspaces/:workspaceId',
      {
        config: { access: 'workspace:delete' },
        schema: {
          tags: ['Workspaces'],
          description:
            'Deletes the workspace with its runs, connections and audit log. Needs its exact name. Cannot be undone.',
          params: workspaceParams,
          body: workspaceDeletion,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { userId, workspaceId } = tenant;
        await withContext(db, tenant, async (tx) => {
          const [found] = await tx.select().from(workspace).where(eq(workspace.id, workspaceId));
          if (found?.name !== request.body.name) {
            throw new AppError('BAD_REQUEST', 'That is not the name of this workspace');
          }
          const { rows } = await tx.execute<{ outcome: string }>(
            sql`select delete_workspace(${workspaceId}) as outcome`,
          );
          const outcome = rows[0]!.outcome;
          if (outcome === 'active') {
            throw new AppError('CONFLICT', 'Runs are in progress. Cancel them first');
          }
          if (outcome !== 'deleted') {
            throw new AppError('FORBIDDEN', 'Only an owner can delete a workspace');
          }
          // Its own audit log is gone with it.
          await writeAccountEvent(tx, {
            actorUserId: userId,
            action: 'workspace.deleted',
            target: ['workspace', workspaceId],
            requestId: request.id,
          });
        });
        request.log.warn({ userId, workspaceId }, 'workspace deleted');
        return reply.status(204).send(null);
      },
    );

    app.patch(
      '/workspaces/:workspaceId',
      {
        config: { access: 'workspace:update' },
        schema: {
          tags: ['Workspaces'],
          params: workspaceParams,
          body: workspacePatch,
          response: { 200: dataOf(workspaceSchema) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { workspaceId, role } = tenant;
        const row = await withContext(db, tenant, async (tx) => {
          const [before] = await tx
            .select()
            .from(workspace)
            .where(eq(workspace.id, workspaceId))
            .for('update');
          // The form sends every setting. The audit log must not call an old one a change.
          const changed = Object.fromEntries(
            Object.entries(request.body).filter(
              ([name, value]) => before![name as keyof typeof request.body] !== value,
            ),
          );
          if ('approvalNeedsSecondFactor' in changed) {
            const [person] = await tx.select().from(user).where(eq(user.id, tenant.userId));
            // On without one would lock this person out. Off without one would make the rule useless.
            if (!person!.twoFactorEnabled) {
              throw new AppError(
                'FORBIDDEN',
                'To change the second factor for approvals, turn on your own in your account first',
              );
            }
          }
          const rows = await tx
            .update(workspace)
            // A new budget deserves its own warning.
            .set({
              ...request.body,
              ...(request.body.monthlyBudgetUsd !== undefined && { budgetWarnedFor: null }),
            })
            .where(eq(workspace.id, workspaceId))
            .returning();
          await recordAudit(tx, request, {
            workspaceId,
            action: 'workspace.updated',
            target: ['workspace', workspaceId],
            metadata: changed,
          });
          return rows[0]!;
        });
        return { data: present(row, role) };
      },
    );
  };
