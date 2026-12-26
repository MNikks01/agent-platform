import {
  dataOf,
  pageOf,
  pageQuery,
  workspace as workspaceSchema,
  workspaceInput,
  workspaceParams,
  workspacePatch,
  type Role,
} from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import { actorOf, tenantOf } from '../common/access.ts';
import { recordAudit } from './audit.ts';

const { workspace, workspaceMember } = schema;

const present = (row: typeof workspace.$inferSelect, role: Role) => ({
  id: row.id,
  name: row.name,
  role,
  allowSelfApproval: row.allowSelfApproval,
  monthlyBudgetUsd: row.monthlyBudgetUsd,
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
          const rows = await tx
            .update(workspace)
            .set(request.body)
            .where(eq(workspace.id, workspaceId))
            .returning();
          await recordAudit(tx, request, {
            workspaceId,
            action: 'workspace.updated',
            target: ['workspace', workspaceId],
            metadata: request.body,
          });
          return rows[0]!;
        });
        return { data: present(row, role) };
      },
    );
  };
