import { workspaceParams } from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { Readable } from 'node:stream';
import { tenantOf } from '../common/access.ts';
import type { Config } from '../config.ts';
import { recordAudit } from './audit.ts';

/** Rows read at once. Reports can be large, and only one batch is in memory. */
const BATCH = 100;

type Row = Record<string, unknown>;
interface Part {
  name: string;
  /** Rows of the workspace after the given one, in the order of its key. */
  read: (tx: Transaction, workspaceId: string, after: Row | undefined) => Promise<Row[]>;
}

/** `left` names what stays out: secrets, and what only means something to the running program. */
function part(name: string, table: PgTable, key: string[], left: string[] = []): Part {
  const all: Record<string, PgColumn> = getTableColumns(table);
  const columns = Object.fromEntries(
    Object.entries(all).filter(([field]) => !left.includes(field)),
  );
  const order = key.map((field) => sql`${all[field]!}`);
  const comma = sql`, `;
  return {
    name,
    read(tx, workspaceId, after) {
      const values = key.map((field) => sql`${after?.[field]}`);
      const rest: SQL | undefined =
        after && sql`(${sql.join(order, comma)}) > (${sql.join(values, comma)})`;
      return tx
        .select(columns)
        .from(table)
        .where(and(sql`${all.workspaceId!} = ${workspaceId}`, rest))
        .orderBy(...order)
        .limit(BATCH);
    },
  };
}

const { user, workspaceMember } = schema;
const members: Part = {
  name: 'member',
  read: (tx, workspaceId, after) =>
    tx
      .select({
        userId: workspaceMember.userId,
        name: user.name,
        email: user.email,
        role: workspaceMember.role,
        createdAt: workspaceMember.createdAt,
      })
      .from(workspaceMember)
      .innerJoin(user, eq(user.id, workspaceMember.userId))
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          after && sql`${workspaceMember.userId} > ${after.userId}`,
        ),
      )
      .orderBy(workspaceMember.userId)
      .limit(BATCH),
};

/**
 * Every part names the workspace itself. Row-level security alone would let a person's memberships of
 * other workspaces through, because everyone may see their own.
 */
const PARTS: Part[] = [
  members,
  part('invitation', schema.workspaceInvitation, ['id'], ['tokenHash']),
  part('agent_settings', schema.agentSettings, ['agentId', 'version']),
  part('integration', schema.integration, ['kind'], ['sealedCredential']),
  part('integration_state', schema.integrationState, ['id']),
  part('run', schema.agentExecution, ['id'], ['state', 'leaseOwner', 'leaseExpiresAt']),
  part('run_event', schema.executionEvent, ['executionId', 'sequence']),
  part('tool_call', schema.toolExecution, ['id']),
  part('approval', schema.approval, ['id']),
  part('model_usage', schema.usageRecord, ['id']),
  part('feedback', schema.feedback, ['executionId', 'userId']),
  part('audit_seal', schema.auditSeal, ['number']),
  part('audit_entry', schema.auditLog, ['id']),
];

/**
 * One JSON object for each line. Each batch is a transaction of its own, because a slow reader would
 * otherwise hold one open for minutes. So what changes meanwhile can appear in one part and not in another.
 */
async function* lines(db: Database, context: { userId: string; workspaceId: string }) {
  const line = (type: string, data: object) => `${JSON.stringify({ type, data })}\n`;
  const [workspace] = await withContext(db, context, (tx) =>
    tx.select().from(schema.workspace).where(eq(schema.workspace.id, context.workspaceId)),
  );
  yield line('workspace', { ...workspace, exportedAt: new Date() });
  const rows: Record<string, number> = {};
  for (const { name, read } of PARTS) {
    rows[name] = 0;
    let after: Row | undefined;
    do {
      const batch = await withContext(db, context, (tx) => read(tx, context.workspaceId, after));
      if (batch.length) yield batch.map((row) => line(name, row)).join('');
      rows[name] += batch.length;
      after = batch.length === BATCH ? batch.at(-1) : undefined;
    } while (after);
  }
  // Without this line the file is not complete.
  yield line('end', { rows });
}

export const exportRoutes =
  (db: Database, config: Config): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/export',
      {
        config: {
          access: 'workspace:export',
          rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MINUTE },
        },
        schema: {
          tags: ['Workspaces'],
          description:
            'Everything the workspace holds, as JSON Lines, without credentials. The last line has the type "end".',
          params: workspaceParams,
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { workspaceId } = tenant;
        await withContext(db, tenant, (tx) =>
          recordAudit(tx, request, {
            workspaceId,
            action: 'workspace.exported',
            target: ['workspace', workspaceId],
          }),
        );
        const day = new Date().toISOString().slice(0, 10);
        return reply
          .type('application/x-ndjson')
          .header('content-disposition', `attachment; filename="workspace-${day}.jsonl"`)
          .header('cache-control', 'no-store')
          .send(Readable.from(lines(db, tenant)));
      },
    );
  };
