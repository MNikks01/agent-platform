import { AppError, workspaceParams } from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
  part('alert_source', schema.alertSource, ['workspaceId'], ['keyHash']),
  part('alert_incident', schema.alertIncident, ['id']),
  part('run', schema.agentExecution, ['id'], ['state', 'leaseOwner', 'leaseExpiresAt']),
  part('run_event', schema.executionEvent, ['executionId', 'sequence']),
  part('tool_call', schema.toolExecution, ['id']),
  part('approval', schema.approval, ['id']),
  part('model_usage', schema.usageRecord, ['id']),
  part('feedback', schema.feedback, ['executionId', 'userId']),
  part('audit_seal', schema.auditSeal, ['number']),
  part('audit_entry', schema.auditLog, ['id']),
];

/** An open snapshot keeps Postgres from cleaning up, and holds a connection of the pool. */
const MAX_MS = 5 * 60_000;
/** Longer than the pool's limit, because the person's connection decides how fast it goes. */
const MAX_STALL = '60s';
/** In this process. Each needs a connection, and the memory of a batch. */
const MAX_RUNNING = 2;

interface Written {
  rows: Record<string, number>;
  sha256: string;
}

/** One JSON object for each line. The last one says what a whole file holds. */
async function* lines(tx: Transaction, workspaceId: string, written: Written) {
  const hash = createHash('sha256');
  const line = (type: string, data: object) => `${JSON.stringify({ type, data })}\n`;
  const counted = (text: string) => {
    hash.update(text);
    return text;
  };
  const [workspace] = await tx
    .select()
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId));
  yield counted(line('workspace', { ...workspace, exportedAt: new Date() }));
  for (const { name, read } of PARTS) {
    written.rows[name] = 0;
    let after: Row | undefined;
    do {
      const batch = await read(tx, workspaceId, after);
      if (batch.length) yield counted(batch.map((row) => line(name, row)).join(''));
      written.rows[name] += batch.length;
      after = batch.length === BATCH ? batch.at(-1) : undefined;
    } while (after);
  }
  written.sha256 = hash.digest('hex');
  yield line('end', written);
}

/**
 * Writes the export into `file`. Everything is read in one transaction that sees one moment, so no part
 * contradicts another. `onOpen` is called when nothing but the reading can fail any more.
 */
function write(
  db: Database,
  context: { userId: string; workspaceId: string },
  file: PassThrough,
  onOpen: () => void,
) {
  const { workspaceId } = context;
  const written: Written = { rows: {}, sha256: '' };
  return withContext(
    db,
    context,
    async (tx) => {
      await tx.execute(
        sql`select set_config('idle_in_transaction_session_timeout', ${MAX_STALL}, true)`,
      );
      const { rows } = await tx.execute<{ free: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${`export ${workspaceId}`}, 0)) as free`,
      );
      if (!rows[0]!.free) {
        throw new AppError('CONFLICT', 'An export of this workspace is running already');
      }
      onOpen();
      await pipeline(lines(tx, workspaceId, written), file, {
        signal: AbortSignal.timeout(MAX_MS),
      });
      return written;
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export const exportRoutes =
  (db: Database, config: Config): FastifyPluginAsyncZod =>
  async (app) => {
    let running = 0;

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
            'Everything the workspace holds at one moment, as JSON Lines, without credentials. Only a file whose last line has the type "end" is whole. That line has the number of objects and a SHA-256 of all lines before it.',
          params: workspaceParams,
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { workspaceId } = tenant;
        const record = (
          action: 'workspace.exported' | 'workspace.export_finished',
          metadata: Record<string, unknown> = {},
        ) =>
          withContext(db, tenant, (tx) =>
            recordAudit(tx, request, {
              workspaceId,
              action,
              target: ['workspace', workspaceId],
              metadata,
            }),
          );
        if (running >= MAX_RUNNING) {
          throw new AppError(
            'UNAVAILABLE',
            'Other exports are running. Try again in a few minutes',
          );
        }
        running++;
        const file = new PassThrough();
        const { promise: opened, resolve, reject } = Promise.withResolvers<true>();
        // Only a file that was taken to its end counts as received.
        const received = new Promise((done, fail) => {
          reply.raw.once('finish', done);
          reply.raw.once('close', () => fail(new Error('The reader left')));
        });
        received.catch(() => file.destroy());
        const work = async () => {
          await record('workspace.exported');
          const { sha256 } = await write(db, tenant, file, () => resolve(true));
          await received;
          await record('workspace.export_finished', { sha256 });
        };
        void work()
          .catch((err: unknown) => {
            request.log.warn({ err }, 'an export was not finished');
            reject(err);
            // Breaks the connection, so that nobody takes a part for the whole.
            file.destroy();
          })
          .finally(() => running--);
        await opened;
        const day = new Date().toISOString().slice(0, 10);
        return reply
          .type('application/x-ndjson')
          .header('content-disposition', `attachment; filename="workspace-${day}.jsonl"`)
          .header('cache-control', 'no-store')
          .send(file);
      },
    );
  };
