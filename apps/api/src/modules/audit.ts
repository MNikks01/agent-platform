import { auditEntry, pageOf, pageQuery, workspaceParams } from '@platform/contracts';
import {
  schema,
  withContext,
  writeAudit,
  type AuditEntry,
  type Database,
  type Transaction,
} from '@platform/database';
import { desc, eq, getTableColumns, lt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { actorOf, tenantOf } from '../common/access.ts';

/** Writes in the caller's transaction, as the signed-in user. */
export const recordAudit = (
  tx: Transaction,
  request: FastifyRequest,
  entry: Omit<AuditEntry, 'actorUserId' | 'requestId'>,
): Promise<void> =>
  writeAudit(tx, { ...entry, actorUserId: actorOf(request).userId, requestId: request.id });

export const auditRoutes =
  (db: Database): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/audit-logs',
      {
        config: { access: 'audit:read' },
        schema: {
          tags: ['Audit'],
          params: workspaceParams,
          querystring: pageQuery,
          response: { 200: pageOf(auditEntry) },
        },
      },
      async (request) => {
        const { cursor, limit } = request.query;
        const { auditLog, user } = schema;
        const rows = await withContext(db, tenantOf(request), (tx) =>
          tx
            .select({ ...getTableColumns(auditLog), actorName: user.name })
            .from(auditLog)
            .innerJoin(user, eq(user.id, auditLog.actorUserId))
            .where(cursor ? lt(auditLog.id, cursor) : undefined)
            .orderBy(desc(auditLog.id))
            .limit(limit + 1),
        );
        const page = rows.slice(0, limit);
        return {
          data: page.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
          nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
        };
      },
    );
  };
