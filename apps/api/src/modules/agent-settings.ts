import {
  findSettings,
  type Agent,
  type AgentRegistry,
  type Settings,
} from '@platform/agent-runtime';
import {
  agentSettings as settingsSchema,
  agentSettingsChange,
  agentSettingsParams,
  AppError,
  dataOf,
  workspaceParams,
  type AgentSettings,
} from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import { desc } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import { recordAudit } from './audit.ts';

const { agentSettings } = schema;

const present = (
  { id: agentId, defaultMode }: Agent,
  row: Settings | undefined,
): AgentSettings => ({
  agentId,
  version: row?.version ?? 0,
  enabled: row?.enabled ?? true,
  mode: row?.mode ?? defaultMode,
  model: row?.model ?? null,
  maxTokens: row?.maxTokens ?? null,
  maxMinutes: row?.maxMinutes ?? null,
  maxCostUsd: row?.maxCostUsd ?? null,
  changedAt: row?.createdAt.toISOString() ?? null,
});

export const agentSettingsRoutes =
  (db: Database, agents: AgentRegistry): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/agent-settings',
      {
        config: { access: 'workspace:read' },
        schema: {
          tags: ['Agents'],
          description: 'What this workspace has set for each agent.',
          params: workspaceParams,
          response: { 200: dataOf(z.array(settingsSchema)) },
        },
      },
      async (request) => {
        const rows = await withContext(db, tenantOf(request), (tx) =>
          tx
            .selectDistinctOn([agentSettings.agentId])
            .from(agentSettings)
            .orderBy(agentSettings.agentId, desc(agentSettings.version)),
        );
        const byAgent = new Map(rows.map((row) => [row.agentId, row]));
        return { data: [...agents.values()].map((agent) => present(agent, byAgent.get(agent.id))) };
      },
    );

    app.put(
      '/workspaces/:workspaceId/agent-settings/:agentId',
      {
        config: { access: 'workspace:update' },
        schema: {
          tags: ['Agents'],
          description:
            'Sets an agent for this workspace, as a new version. Runs in progress keep the version they started with, except that a stricter mode applies to them at once.',
          params: agentSettingsParams,
          body: agentSettingsChange,
          response: { 200: dataOf(settingsSchema) },
        },
      },
      async (request) => {
        const { userId, workspaceId } = tenantOf(request);
        const { agentId } = request.params;
        const { version: seen, ...settings } = request.body;
        const agent = agents.get(agentId);
        if (!agent) throw new AppError('NOT_FOUND', 'Agent not found');
        const row = await withContext(db, tenantOf(request), async (tx) => {
          const current = await findSettings(tx, workspaceId, agentId);
          const [saved] =
            (current?.version ?? 0) === seen
              ? await tx
                  .insert(agentSettings)
                  .values({
                    ...settings,
                    workspaceId,
                    agentId,
                    version: seen + 1,
                    changedBy: userId,
                  })
                  .onConflictDoNothing()
                  .returning()
              : [];
          if (!saved) {
            throw new AppError('CONFLICT', 'Someone else changed these settings. Load them again');
          }
          await recordAudit(tx, request, {
            workspaceId,
            action: 'agent.settings_changed',
            target: ['agent', agentId],
            metadata: { version: saved.version, ...settings },
          });
          return saved;
        });
        return { data: present(agent, row) };
      },
    );
  };
