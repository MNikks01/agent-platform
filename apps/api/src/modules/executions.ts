import {
  cancelExecution,
  createExecution,
  hiddenFrom,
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
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  max,
  notInArray,
  or,
  type AnyColumn,
  sql,
  sum,
} from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { ExecutionStatus, Role } from '@platform/contracts';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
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
  try {
    if (execution.status === 'QUEUED') await notifier.enqueue(execution);
    await notifier.changed(execution.id);
  } catch (err) {
    log.warn({ err, executionId: execution.id }, 'could not notify workers');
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
    parentExecutionId: row.parentExecutionId,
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
      isFor: agent.isFor,
      isNotFor: agent.isNotFor,
      readPermission: agent.readPermission,
      defaultMode: agent.defaultMode,
      inputSchema: z.toJSONSchema(agent.input, { io: 'input' }),
      tools: agent.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        risk: tool.risk,
        effect: tool.effect,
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
          querystring: pageQuery.extend({
            status: z.enum(EXECUTION_STATUSES).optional(),
            agentId: z.string().max(100).optional(),
          }),
          response: { 200: pageOf(executionSchema) },
        },
      },
      async (request) => {
        const { cursor, limit, status, agentId } = request.query;
        return withContext(db, tenantOf(request), async (tx) => {
          const rows = await tx
            .select()
            .from(agentExecution)
            .where(
              and(
                visibleTo(agents, tenantOf(request).role),
                status ? eq(agentExecution.status, status) : undefined,
                agentId ? eq(agentExecution.agentId, agentId) : undefined,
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
        const DAY_MS = 24 * 60 * 60 * 1000;
        const { days } = request.query;
        const today = Date.parse(new Date().toISOString().slice(0, 10));
        const since = new Date(today - (days - 1) * DAY_MS);
        const tenant = tenantOf(request);
        const hidden = hiddenFrom(agents, tenant.role);
        return withContext(db, tenant, async (tx) => {
          const dayOf = (column: AnyPgColumn) =>
            sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD')`;
          const runs = await tx
            .select({
              agentId: agentExecution.agentId,
              status: agentExecution.status,
              day: dayOf(agentExecution.createdAt),
              total: count(),
              tokens: sum(agentExecution.tokensUsed).mapWith(Number),
              last: max(agentExecution.createdAt),
            })
            .from(agentExecution)
            .where(gte(agentExecution.createdAt, since))
            // By position: the same expression written twice would carry two different parameters.
            .groupBy(sql`1, 2, 3`);
          const answered = (tokens: AnyColumn) =>
            sql`coalesce(sum(${tokens}) filter (where not ${usageRecord.isEstimate}), 0)`.mapWith(
              Number,
            );
          const models = await tx
            .select({
              model: usageRecord.model,
              calls: count(),
              inputTokens: answered(usageRecord.inputTokens),
              outputTokens: answered(usageRecord.outputTokens),
              unanswered: sql`count(*) filter (where ${usageRecord.isEstimate})`.mapWith(Number),
              cost,
            })
            .from(usageRecord)
            .where(
              and(
                gte(usageRecord.createdAt, since),
                or(isNull(usageRecord.error), usageRecord.isEstimate),
              ),
            )
            .groupBy(usageRecord.model)
            .orderBy(asc(usageRecord.model));
          const costs = await tx
            .select({
              agentId: agentExecution.agentId,
              day: dayOf(usageRecord.createdAt),
              known: sum(usageRecord.costMicroUsd).mapWith(Number),
              isComplete: sql<boolean>`bool_and(${usageRecord.costMicroUsd} is not null)`,
            })
            .from(usageRecord)
            .innerJoin(agentExecution, eq(agentExecution.id, usageRecord.executionId))
            .where(gte(usageRecord.createdAt, since))
            .groupBy(sql`1, 2`);
          const [month] = await tx
            .select({ spent: sum(usageRecord.costMicroUsd).mapWith(Number) })
            .from(usageRecord)
            .where(gte(usageRecord.createdAt, sql`date_trunc('month', now(), 'UTC')`));

          const total = (rows: { total: number }[]) =>
            rows.reduce((all, row) => all + row.total, 0);
          const dollars = (rows: { known: number | null }[]) =>
            rows.reduce((all, row) => all + (row.known ?? 0), 0) / 1_000_000;
          const isFailed = ({ status }: { status: ExecutionStatus }) =>
            status === 'FAILED' || status === 'TIMED_OUT';
          const shown = (agentId: string) => (hidden.includes(agentId) ? null : agentId);
          const byAgent = [...new Set(runs.map((row) => shown(row.agentId)))].map((agentId) => {
            const own = runs.filter((row) => shown(row.agentId) === agentId);
            const spent = costs.filter((row) => shown(row.agentId) === agentId);
            return {
              agentId,
              runs: total(own),
              completed: total(own.filter(({ status }) => status === 'COMPLETED')),
              failed: total(own.filter(isFailed)),
              tokens: own.reduce((all, row) => all + row.tokens, 0),
              estimatedCostUsd: spent.every((row) => row.isComplete) ? dollars(spent) : null,
              lastRunAt: new Date(Math.max(...own.map(({ last }) => Number(last)))).toISOString(),
            };
          });
          return {
            data: {
              since: since.toISOString(),
              executions: Object.fromEntries(
                EXECUTION_STATUSES.map((status) => [
                  status,
                  total(runs.filter((row) => row.status === status)),
                ]),
              ) as Record<ExecutionStatus, number>,
              models: models.map((row) => ({ ...row, estimatedCostUsd: toNumber(row.cost) })),
              agents: byAgent.sort((a, b) => b.runs - a.runs),
              days: Array.from({ length: days }, (_, index) => {
                const day = new Date(since.getTime() + index * DAY_MS).toISOString().slice(0, 10);
                const own = runs.filter((row) => row.day === day);
                return {
                  day,
                  runs: total(own),
                  failed: total(own.filter(isFailed)),
                  estimatedCostUsd: dollars(costs.filter((row) => row.day === day)),
                };
              }),
              spentThisMonthUsd: (month?.spent ?? 0) / 1_000_000,
            },
          };
        });
      },
    );
  };
