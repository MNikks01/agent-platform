import { auditEntry, pageOf, pageQuery, workspaceParams } from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import { desc, lt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { actorOf, tenantOf } from '../common/access.ts';

type AuditAction =
  | 'workspace.created'
  | 'workspace.renamed'
  | 'member.role_changed'
  | 'member.removed'
  | 'invitation.created'
  | 'invitation.revoked'
  | 'invitation.accepted';

/** Writes in the caller's transaction: a change and its audit entry commit together or not at all. */
export async function recordAudit(
  tx: Transaction,
  request: FastifyRequest,
  entry: {
    workspaceId: string;
    action: AuditAction;
    target: [type: 'workspace' | 'user' | 'invitation', id: string];
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(schema.auditLog).values({
    workspaceId: entry.workspaceId,
    actorUserId: actorOf(request).userId,
    action: entry.action,
    targetType: entry.target[0],
    targetId: entry.target[1],
    metadata: entry.metadata ?? {},
    requestId: request.id,
  });
}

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
        const { auditLog } = schema;
        const rows = await withContext(db, tenantOf(request), (tx) =>
          tx
            .select()
            .from(auditLog)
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
