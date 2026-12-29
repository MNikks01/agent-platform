import type { AuditSource } from '@platform/agents/security-analyst';
import { schema, withContext, type Database } from '@platform/database';
import { and, desc, eq, gte, lt } from 'drizzle-orm';

const MAX_ENTRIES = 5_000;

/** Reads the workspace's own audit log. Row-level security keeps it to that workspace. */
export function createAuditSource(db: Database): AuditSource {
  const { auditLog, user } = schema;
  return async ({ from, to }, { workspaceId, userId }) => {
    const rows = await withContext(db, { workspaceId, userId }, (tx) =>
      tx
        .select({ entry: auditLog, actor: user.email })
        .from(auditLog)
        .innerJoin(user, eq(user.id, auditLog.actorUserId))
        .where(
          and(
            eq(auditLog.workspaceId, workspaceId),
            gte(auditLog.createdAt, new Date(from * 1000)),
            lt(auditLog.createdAt, new Date(to * 1000)),
          ),
        )
        .orderBy(desc(auditLog.id))
        .limit(MAX_ENTRIES),
    );
    return {
      complete: rows.length < MAX_ENTRIES,
      records: rows.map(({ entry, actor }) => ({
        time: entry.createdAt.getTime() / 1000,
        actor,
        action: entry.action,
        targetType: entry.targetType,
        target: entry.targetId,
        metadata: entry.metadata,
      })),
    };
  };
}
