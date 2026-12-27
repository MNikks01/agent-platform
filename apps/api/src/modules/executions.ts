import {
  cancelExecution,
  createExecution,
  hiddenFrom,
  needsApproval,
  type AgentRegistry,
  type Execution,
  type Notifier,
} from '@platform/agent-runtime';
import {
  agentSummary,
  AppError,
  dataOf,
  execution as executionSchema,
  executionDetail,
  EXECUTION_STATUSES,
  executionInput,
  executionParams,
  idempotencyHeaders,
  pageOf,
  pageQuery,
  roleHasPermission,
  usageSummary,
  workspaceParams,
} from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import { and, asc, count, desc, eq, gte, inArray, lt, notInArray, sql, sum } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { Role } from '@platform/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import type { Config } from '../config.ts';

const { agentExecution, toolExecution, usageRecord } = schema;

export interface RuntimeDependencies {
  config: Config;
  db: Database;
  agents: AgentRegistry;
  notifier: Notifier;
  log: FastifyBaseLogger;
}

export const callerOf = (request: FastifyRequest) => {
  const { userId, workspaceId } = tenantOf(request);
  return { userId, workspaceId, requestId: request.id };
};

/** The run is saved by now. If Redis is down, the worker's recovery finds it instead. */
export async function announce(
  { notifier, log }: RuntimeDependencies,
  execution: Execution,
): Promise<void> {
  const { id, workspaceId, initiatedBy, status, queueGeneration } = execution;
  try {
    if (status === 'QUEUED') {
      const ref = { executionId: id, workspaceId, userId: initiatedBy };
      await notifier.enqueue(ref, queueGeneration);
    }
    await notifier.changed(id);
  } catch (err) {
    log.warn({ err, executionId: id }, 'could not notify workers');
  }
}

/** Some agents read what not every member may see, so their runs are hidden like a stranger's. */
export const visibleTo = (agents: AgentRegistry, role: Role) =>
  notInArray(agentExecution.agentId, hiddenFrom(agents, role));

const isoOrNull = (date: Date | null) => date?.toISOString() ?? null;

/** Dollars, or null if any call used a model whose price is not known. */
const cost = sql<string | null>`case when bool_or(${usageRecord.costMicroUsd} is null) then null
  else sum(${usageRecord.costMicroUsd}) / 1000000.0 end`;
const toNumber = (value: string | null) => (value === null ? null : Number(value));

async function present(tx: Transaction, rows: Execution[]) {
  const ids = rows.map((row) => row.id);
  const costs = ids.length
    ? await tx
        .select({ id: usageRecord.executionId, cost })
        .from(usageRecord)
        .where(inArray(usageRecord.executionId, ids))
        .groupBy(usageRecord.executionId)
    : [];
  const costOf = new Map(costs.map((row) => [row.id, toNumber(row.cost)]));
  return rows.map((row) => ({
    id: row.id,
    agentId: row.agentId,
    agentVersion: row.agentVersion,
    status: row.status,
    currentStep: row.currentStep,
    initiatedBy: row.initiatedBy,
    input: row.input,
    output: row.output,
    error: row.error,
    usage: {
      steps: row.stepsUsed,
      toolCalls: row.toolCallsUsed,
      tokens: row.tokensUsed,
      estimatedCostUsd: costOf.has(row.id) ? costOf.get(row.id)! : 0,
      activeMs: row.activeMs,
    },
    cancelRequested: row.cancelRequestedAt !== null,
    createdAt: row.createdAt.toISOString(),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
  }));
}

export const executionRoutes =
  (deps: RuntimeDependencies): FastifyPluginAsyncZod =>
  async (app) => {
    const { config, db, agents } = deps;
    const summaries = [...agents.values()].map((agent) => ({
      id: agent.id,
      version: agent.version,
      name: agent.name,
      description: agent.description,
      readPermission: agent.readPermission,
      inputSchema: z.toJSONSchema(agent.input, { io: 'input' }),
      tools: agent.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        risk: tool.risk,
        needsApproval: needsApproval(tool),
      })),
      limits: { ...agent.limits },
    }));

    app.get(
      '/agents',
      {
        config: { access: 'session' },
        schema: { tags: ['Agents'], response: { 200: dataOf(z.array(agentSummary)) } },
      },
      async () => ({ data: summaries }),
    );

    app.post(
      '/workspaces/:workspaceId/executions',
      {
        config: { access: 'execution:run' },
        schema: {
          tags: ['Executions'],
          description:
            'Starts a run. Repeating a request with the same Idempotency-Key returns the first run.',
          params: workspaceParams,
          headers: idempotencyHeaders,
          body: executionInput,
          response: { 200: dataOf(executionSchema), 201: dataOf(executionSchema) },
        },
      },
      async (request, reply) => {
        const agent = agents.get(request.body.agentId);
        if (!agent) throw new AppError('NOT_FOUND', 'Agent not found');
        if (!roleHasPermission(tenantOf(request).role, agent.readPermission)) {
          throw new AppError('FORBIDDEN', `Your role does not include ${agent.readPermission}`);
        }
        const input = agent.input.safeParse(request.body.input);
        if (!input.success) {
          throw new AppError('VALIDATION_FAILED', z.prettifyError(input.error));
        }
        const caller = callerOf(request);
        const { execution, created } = await createExecution(db, caller, {
          agent,
          input: input.data,
          idempotencyKey: request.headers['idempotency-key'],
          maxActivePerWorkspace: config.MAX_ACTIVE_RUNS,
        });
        if (created) await announce(deps, execution);
        const [data] = await withContext(db, caller, (tx) => present(tx, [execution]));
        return reply.status(created ? 201 : 200).send({ data: data! });
      },
    );

    app.get(
      '/workspaces/:workspaceId/executions',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          params: workspaceParams,
          querystring: pageQuery.extend({ status: z.enum(EXECUTION_STATUSES).optional() }),
          response: { 200: pageOf(executionSchema) },
        },
      },
      async (request) => {
        const { cursor, limit, status } = request.query;
        return withContext(db, tenantOf(request), async (tx) => {
          const rows = await tx
            .select()
            .from(agentExecution)
            .where(
              and(
                visibleTo(agents, tenantOf(request).role),
                status ? eq(agentExecution.status, status) : undefined,
                cursor ? lt(agentExecution.id, cursor) : undefined,
              ),
            )
            .orderBy(desc(agentExecution.id))
            .limit(limit + 1);
          const page = rows.slice(0, limit);
          return {
            data: await present(tx, page),
            nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
          };
        });
      },
    );

    app.get(
      '/workspaces/:workspaceId/executions/:executionId',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          params: executionParams,
          response: { 200: dataOf(executionDetail) },
        },
      },
      async (request) => {
        const { executionId } = request.params;
        return withContext(db, tenantOf(request), async (tx) => {
          const rows = await tx
            .select()
            .from(agentExecution)
            .where(
              and(eq(agentExecution.id, executionId), visibleTo(agents, tenantOf(request).role)),
            );
          const [data] = await present(tx, rows);
          if (!data) throw new AppError('NOT_FOUND', 'Execution not found');
          const calls = await tx
            .select()
            .from(toolExecution)
            .where(eq(toolExecution.executionId, executionId))
            .orderBy(asc(toolExecution.id));
          const toolExecutions = calls.map((call) => ({
            ...call,
            startedAt: isoOrNull(call.startedAt),
            finishedAt: isoOrNull(call.finishedAt),
          }));
          return { data: { ...data, toolExecutions } };
        });
      },
    );

    app.post(
      '/workspaces/:workspaceId/executions/:executionId/cancel',
      {
        config: { access: 'execution:run' },
        schema: {
          tags: ['Executions'],
          description: 'Stops a run. A running one stops within seconds.',
          params: executionParams,
          response: { 202: dataOf(executionSchema) },
        },
      },
      async (request, reply) => {
        const caller = callerOf(request);
        const { executionId } = request.params;
        const [visible] = await withContext(db, caller, (tx) =>
          tx
            .select({ id: agentExecution.id })
            .from(agentExecution)
            .where(
              and(eq(agentExecution.id, executionId), visibleTo(agents, tenantOf(request).role)),
            ),
        );
        if (!visible) throw new AppError('NOT_FOUND', 'Execution not found');
        const execution = await cancelExecution(db, caller, executionId);
        await announce(deps, execution);
        const [data] = await withContext(db, caller, (tx) => present(tx, [execution]));
        return reply.status(202).send({ data: data! });
      },
    );

    app.get(
      '/workspaces/:workspaceId/usage',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          description: 'Runs and model usage over the last days. Costs are estimates.',
          params: workspaceParams,
          querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
          response: { 200: dataOf(usageSummary) },
        },
      },
      async (request) => {
        const since = new Date(Date.now() - request.query.days * 24 * 60 * 60 * 1000);
        return withContext(db, tenantOf(request), async (tx) => {
          const runs = await tx
            .select({ status: agentExecution.status, total: count() })
            .from(agentExecution)
            .where(gte(agentExecution.createdAt, since))
            .groupBy(agentExecution.status);
          const models = await tx
            .select({
              model: usageRecord.model,
              calls: count(),
              inputTokens: sum(usageRecord.inputTokens).mapWith(Number),
              outputTokens: sum(usageRecord.outputTokens).mapWith(Number),
              cost,
            })
            .from(usageRecord)
            .where(gte(usageRecord.createdAt, since))
            .groupBy(usageRecord.model)
            .orderBy(asc(usageRecord.model));
          const totalOf = new Map(runs.map((row) => [row.status, row.total]));
          return {
            data: {
              since: since.toISOString(),
              executions: Object.fromEntries(
                EXECUTION_STATUSES.map((status) => [status, totalOf.get(status) ?? 0]),
              ) as Record<(typeof EXECUTION_STATUSES)[number], number>,
              models: models.map((row) => ({ ...row, estimatedCostUsd: toNumber(row.cost) })),
            },
          };
        });
      },
    );
  };
