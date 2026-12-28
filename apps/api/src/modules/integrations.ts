import { ToolError } from '@platform/agent-runtime';
import {
  AppError,
  dataOf,
  integration as integrationSchema,
  integrationCheck,
  integrationInput,
  integrationParams,
  workspaceParams,
} from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import {
  checkConnection,
  createSecretBox,
  loadConnections,
  parseNetworks,
  saveConnection,
} from '@platform/integrations';
import { asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import type { Config } from '../config.ts';
import { recordAudit } from './audit.ts';

const { integration } = schema;
const CHECK_TIMEOUT_MS = 15_000;

const present = (row: typeof integration.$inferSelect) => ({
  kind: row.kind,
  url: row.url,
  credentialType: row.credentialType,
  updatedAt: row.updatedAt.toISOString(),
});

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
        const rows = await withContext(db, tenantOf(request), (tx) =>
          tx.select().from(integration).orderBy(asc(integration.kind)),
        );
        return { data: rows.map(present) };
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
        const row = await withContext(db, tenant, async (tx) => {
          const saved = await saveConnection(tx, box, workspaceId, kind, request.body);
          await recordAudit(tx, request, {
            workspaceId,
            action: 'integration.connected',
            target: ['integration', kind],
            metadata: { url: saved.url, credentialType: saved.credentialType },
          });
          return saved;
        });
        return { data: present(row) };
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
        const { workspaceId } = tenant;
        const { kind } = request.params;
        const connections = await withContext(db, tenant, (tx) =>
          loadConnections(tx, box, workspaceId),
        );
        const connection = connections[kind];
        if (!connection) throw new AppError('NOT_FOUND', 'This system is not connected');
        const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
        try {
          await checkConnection({ kind, workspaceId, connection, isInternal, signal });
          return { data: { ok: true, problem: null } };
        } catch (error) {
          if (error instanceof ToolError) return { data: { ok: false, problem: error.message } };
          if (!signal.aborted) throw error;
          return { data: { ok: false, problem: 'It did not answer in time' } };
        }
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
