import {
  AppError,
  dataOf,
  fitsKind,
  integration as integrationSchema,
  integrationCheck,
  integrationInput,
  integrationParams,
  workspaceParams,
} from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import {
  checkAndRecord,
  createSecretBox,
  parseNetworks,
  saveConnection,
} from '@platform/integrations';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import type { Config } from '../config.ts';
import { recordAudit } from './audit.ts';

const { integration, integrationState } = schema;

/** Periods shown of each connection. */
const STATES = 10;

async function present(tx: Transaction, row: typeof integration.$inferSelect) {
  const states = await tx
    .select()
    .from(integrationState)
    .where(
      and(eq(integrationState.workspaceId, row.workspaceId), eq(integrationState.kind, row.kind)),
    )
    .orderBy(desc(integrationState.id))
    .limit(STATES);
  return {
    kind: row.kind,
    url: row.url,
    credentialType: row.credentialType,
    updatedAt: row.updatedAt.toISOString(),
    states: states.map(({ ok, problem, since, checkedAt }) => ({
      ok,
      problem,
      since: since.toISOString(),
      checkedAt: checkedAt.toISOString(),
    })),
  };
}

/** Connections to a workspace's own systems. A stored secret can be replaced, never read back. */
export const integrationRoutes =
  (db: Database, config: Config): FastifyPluginAsyncZod =>
  async (app) => {
    const box = createSecretBox(config.ENCRYPTION_KEYS);
    const isInternal = parseNetworks(config.INTEGRATION_NETWORKS);

    app.get(
      '/workspaces/:workspaceId/integrations',
      {
        config: { access: 'integration:read' },
        schema: {
          tags: ['Integrations'],
          params: workspaceParams,
          response: { 200: dataOf(z.array(integrationSchema)) },
        },
      },
      async (request) => {
        const data = await withContext(db, tenantOf(request), async (tx) => {
          const rows = await tx.select().from(integration).orderBy(asc(integration.kind));
          const presented = [];
          for (const row of rows) presented.push(await present(tx, row));
          return presented;
        });
        return { data };
      },
    );

    app.put(
      '/workspaces/:workspaceId/integrations/:kind',
      {
        config: { access: 'integration:manage' },
        schema: {
          tags: ['Integrations'],
          description: 'Connects a system, or replaces its address and sign-in details.',
          params: integrationParams,
          body: integrationInput,
          response: { 200: dataOf(integrationSchema) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { workspaceId } = tenant;
        const { kind } = request.params;
        if (!fitsKind(kind, request.body)) {
          throw new AppError('VALIDATION_FAILED', 'This way to sign in does not fit the system');
        }
        const data = await withContext(db, tenant, async (tx) => {
          const saved = await saveConnection(tx, box, workspaceId, kind, request.body);
          await recordAudit(tx, request, {
            workspaceId,
            action: 'integration.connected',
            target: ['integration', kind],
            metadata: { url: saved.url, credentialType: saved.credentialType },
          });
          return present(tx, saved);
        });
        return { data };
      },
    );

    app.post(
      '/workspaces/:workspaceId/integrations/:kind/check',
      {
        config: {
          access: 'integration:manage',
          // It makes this server call an address that a customer chose.
          rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MINUTE },
        },
        schema: {
          tags: ['Integrations'],
          description: 'Asks the connected system one small question.',
          params: integrationParams,
          response: { 200: dataOf(integrationCheck) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const result = await checkAndRecord(db, tenant, request.params.kind, { box, isInternal });
        if (!result) throw new AppError('NOT_FOUND', 'This system is not connected');
        return { data: result };
      },
    );

    app.delete(
      '/workspaces/:workspaceId/integrations/:kind',
      {
        config: { access: 'integration:manage' },
        schema: {
          tags: ['Integrations'],
          params: integrationParams,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { kind } = request.params;
        await withContext(db, tenant, async (tx) => {
          const rows = await tx.delete(integration).where(eq(integration.kind, kind)).returning();
          if (!rows[0]) throw new AppError('NOT_FOUND', 'This system is not connected');
          await recordAudit(tx, request, {
            workspaceId: tenant.workspaceId,
            action: 'integration.removed',
            target: ['integration', kind],
            metadata: { url: rows[0].url },
          });
        });
        return reply.status(204).send(null);
      },
    );
  };
