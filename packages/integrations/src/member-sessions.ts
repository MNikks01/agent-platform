import { currentRole, ToolError } from '@platform/agent-runtime';
import type { Sessions } from '@platform/agents/security-analyst';
import {
  schema,
  sessionCounts,
  withContext,
  type Database,
  type Transaction,
} from '@platform/database';
import { and, count, eq, gt, min, sql } from 'drizzle-orm';

const { session, user, workspaceMember } = schema;

/** Sessions of this platform, seen from one workspace. Row-level security keeps it to its members. */
export function createMemberSessions(db: Database): Sessions {
  const isMember = (workspaceId: string, userId: string) =>
    and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId));
  /** Only owners act on owners, here as everywhere. */
  const isProtected = async (tx: Transaction, workspaceId: string, role: string, by: string) =>
    role === 'OWNER' && (await currentRole(tx, workspaceId, by)) !== 'OWNER';

  return {
    find: (email, { workspaceId, userId: by }) =>
      withContext(db, { workspaceId, userId: by }, async (tx) => {
        const [found] = await tx
          .select({ userId: user.id, role: workspaceMember.role })
          .from(workspaceMember)
          .innerJoin(user, eq(user.id, workspaceMember.userId))
          .where(
            and(
              eq(workspaceMember.workspaceId, workspaceId),
              eq(sql`lower(${user.email})`, email.toLowerCase()),
            ),
          );
        if (!found) return undefined;
        const [open] = await tx
          .select({ total: count(), oldest: min(session.createdAt) })
          .from(session)
          .innerJoin(workspaceMember, isMember(workspaceId, found.userId))
          .where(
            and(eq(session.userId, found.userId), gt(session.expiresAt, sql`now()`), sessionCounts),
          );
        return {
          userId: found.userId,
          open: open!.total,
          oldest: open!.oldest?.toISOString() ?? null,
          isProtected: await isProtected(tx, workspaceId, found.role, by),
        };
      }),

    end: (userId, { workspaceId, userId: by, idempotencyKey }) =>
      withContext(db, { workspaceId, userId: by }, async (tx) => {
        const [found] = await tx
          .select()
          .from(workspaceMember)
          .where(isMember(workspaceId, userId))
          .for('update');
        if (!found) throw new ToolError('MEMBER_NOT_FOUND', 'They are not a member any more');
        if (await isProtected(tx, workspaceId, found.role, by)) {
          throw new ToolError('OWNER_PROTECTED', 'Only an owner may end the sessions of an owner');
        }
        // This very call was made before and its worker died. A new sign-in since then stays.
        if (found.sessionsEndedBy === idempotencyKey) {
          return { at: found.sessionsValidFrom!.toISOString() };
        }
        const [row] = await tx
          .update(workspaceMember)
          .set({
            // The clock that wrote the sessions may be ahead of this one.
            sessionsValidFrom: sql`greatest(now(), (select max(${session.createdAt}) from ${session} where ${session.userId} = ${userId}))`,
            sessionsEndedBy: idempotencyKey,
          })
          .where(isMember(workspaceId, userId))
          .returning();
        return { at: row!.sessionsValidFrom!.toISOString() };
      }),
  };
}
