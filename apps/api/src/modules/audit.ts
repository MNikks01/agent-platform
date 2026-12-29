import {
  auditCheck,
  auditCheckQuery,
  auditEntry,
  dataOf,
  pageOf,
  pageQuery,
  workspaceParams,
} from '@platform/contracts';
import {
  schema,
  withContext,
  writeAudit,
  type AuditEntry,
  type Database,
  type Transaction,
} from '@platform/database';
import { count, desc, eq, getTableColumns, lt, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { actorOf, tenantOf } from '../common/access.ts';
import type { Config } from '../config.ts';

/** Writes in the caller's transaction, as the signed-in user. */
export const recordAudit = (
  tx: Transaction,
  request: FastifyRequest,
  entry: Omit<AuditEntry, 'actorUserId' | 'requestId'>,
): Promise<void> =>
  writeAudit(tx, { ...entry, actorUserId: actorOf(request).userId, requestId: request.id });

export const auditRoutes =
  (db: Database, config: Config): FastifyPluginAsyncZod =>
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

    app.get(
      '/workspaces/:workspaceId/audit-logs/check',
      {
        config: {
          access: 'audit:read',
          // It reads the whole log.
          rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MINUTE },
        },
        schema: {
          tags: ['Audit'],
          description:
            'Recomputes every seal. A fingerprint noted earlier also shows whether the log was replaced as a whole.',
          params: workspaceParams,
          querystring: auditCheckQuery,
          response: { 200: dataOf(auditCheck) },
        },
      },
      async (request) => {
        const { auditLog, auditSeal } = schema;
        const { fingerprint } = request.query;
        return withContext(db, tenantOf(request), async (tx) => {
          const { rows } = await tx.execute<{ number: number | null }>(
            sql`select first_broken_seal() as number`,
          );
          const sealOf = async (number: number) =>
            (await tx.select().from(auditSeal).where(eq(auditSeal.number, number)))[0];
          const brokenAt = rows[0]!.number;
          const broken = brokenAt === null ? undefined : await sealOf(brokenAt);
          const [newest] = await tx
            .select()
            .from(auditSeal)
            .orderBy(desc(auditSeal.number))
            .limit(1);
          const [entries] = await tx
            .select({
              sealed: count(auditLog.seal),
              all: count(),
            })
            .from(auditLog);
          const [seals] = await tx
            .select({ seals: count(), copied: count(auditSeal.archivedAt) })
            .from(auditSeal);
          const [number, hash] = fingerprint?.split('-') ?? [];
          const noted =
            number && Number(number) <= (newest?.number ?? 0) && (await sealOf(Number(number)));
          return {
            data: {
              ...seals!,
              fingerprint: newest ? `${newest.number}-${newest.hash}` : null,
              sealedAt: newest?.sealedAt.toISOString() ?? null,
              sealed: entries!.sealed,
              unsealed: entries!.all - entries!.sealed,
              broken: broken
                ? { number: broken.number, sealedAt: broken.sealedAt.toISOString() }
                : null,
              matches: fingerprint ? !!noted && noted.hash === hash : null,
            },
          };
        });
      },
    );
  };
