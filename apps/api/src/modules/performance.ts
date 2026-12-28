import { hiddenFrom, type AgentRegistry } from '@platform/agent-runtime';
import { dataOf, performanceQuery, performanceSummary, workspaceParams } from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import { and, count, desc, eq, gte, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { Roster } from '@platform/messaging';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { tenantOf } from '../common/access.ts';
import { visibleTo } from './executions.ts';

const { agentExecution, approval, toolExecution, usageRecord } = schema;

const DAY_MS = 24 * 60 * 60 * 1000;
const MOST_FAILURES = 20;
const MOST_TOOLS = 50;
const MOST_MODELS = 20;

const toMs = (value: unknown) => (value === null ? null : Math.round(Number(value)));
/** Null when no row counts. */
const percentile = (share: number, value: SQL, where: SQL) =>
  sql`percentile_cont(${sql.raw(String(share))}) within group (order by ${value}) filter (where ${where})`.mapWith(
    toMs,
  );
const between = (from: SQL, until: SQL) => sql`(extract(epoch from ${until} - ${from}) * 1000)`;
const countOf = (where: SQL) => sql`count(*) filter (where ${where})`.mapWith(Number);

export const performanceRoutes =
  (db: Database, agents: AgentRegistry, roster: Roster): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/performance',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          description:
            'How long runs, tools and models took, what failed, how approvals went, and what waits now.',
          params: workspaceParams,
          querystring: performanceQuery,
          response: { 200: dataOf(performanceSummary) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const today = Date.parse(new Date().toISOString().slice(0, 10));
        const since = new Date(today - (request.query.days - 1) * DAY_MS);
        const visible = visibleTo(agents, tenant.role);
        const { agentId, provider } = request.query;
        const providerOf = sql<string>`split_part(${usageRecord.model}, '/', 1)`;
        const chosen = and(
          visible,
          agentId === undefined ? undefined : eq(agentExecution.agentId, agentId),
          provider === undefined
            ? undefined
            : sql`exists (select 1 from ${usageRecord} where ${usageRecord.executionId} = ${agentExecution.id} and ${providerOf} = ${provider})`,
        );
        const started = gte(agentExecution.createdAt, since);
        const inPeriod = and(started, chosen);
        // Redis may be away. The rest of the page does not need it.
        const present = await roster.present().catch((err: unknown) => {
          request.log.warn({ err }, 'cannot tell which workers are there');
          return null;
        });
        const { status, activeMs, startedAt, createdAt } = agentExecution;
        const isCompleted = sql`${status} = 'COMPLETED'`;
        const callMs = between(sql`${toolExecution.startedAt}`, sql`${toolExecution.finishedAt}`);
        const isTimed = sql`${toolExecution.status} in ('SUCCEEDED', 'FAILED')`;

        return withContext(db, tenant, async (tx) => {
          const byAgent = await tx
            .select({
              agentId: agentExecution.agentId,
              completed: countOf(isCompleted),
              failed: countOf(sql`${status} in ('FAILED', 'TIMED_OUT')`),
              cancelled: countOf(sql`${status} = 'CANCELLED'`),
              averageMs: sql`avg(${activeMs}) filter (where ${isCompleted})`.mapWith(toMs),
              medianMs: percentile(0.5, sql`${activeMs}`, isCompleted),
              p95Ms: percentile(0.95, sql`${activeMs}`, isCompleted),
              p99Ms: percentile(0.99, sql`${activeMs}`, isCompleted),
              medianQueueMs: percentile(
                0.5,
                between(sql`${createdAt}`, sql`${startedAt}`),
                sql`${startedAt} is not null`,
              ),
            })
            .from(agentExecution)
            .where(and(inPeriod, isNotNull(agentExecution.finishedAt)))
            .groupBy(agentExecution.agentId)
            .orderBy(desc(count()), agentExecution.agentId);
          const code = sql<string>`coalesce(${agentExecution.error}->>'code', ${status}::text)`;
          const failures = await tx
            .select({
              agentId: agentExecution.agentId,
              code,
              runs: count(),
              // Ids grow with time, so the largest is the newest.
              executionId: sql<string>`(array_agg(${agentExecution.id} order by ${agentExecution.id} desc))[1]`,
              lastAt: sql`max(${agentExecution.finishedAt})`.mapWith(agentExecution.finishedAt),
            })
            .from(agentExecution)
            .where(and(inPeriod, inArray(status, ['FAILED', 'TIMED_OUT'])))
            .groupBy(agentExecution.agentId, sql`2`)
            .orderBy(desc(count()), sql`2`)
            .limit(MOST_FAILURES);
          const tools = await tx
            .select({
              tool: toolExecution.tool,
              calls: countOf(sql`${toolExecution.startedAt} is not null`),
              failed: countOf(sql`${toolExecution.status} in ('FAILED', 'UNKNOWN')`),
              refused: countOf(sql`${toolExecution.status} = 'DENIED'`),
              medianMs: percentile(0.5, callMs, isTimed),
              p95Ms: percentile(0.95, callMs, isTimed),
            })
            .from(toolExecution)
            .innerJoin(agentExecution, eq(agentExecution.id, toolExecution.executionId))
            .where(
              and(
                inPeriod,
                sql`(${toolExecution.startedAt} is not null or ${toolExecution.status} = 'DENIED')`,
              ),
            )
            .groupBy(toolExecution.tool)
            .orderBy(desc(count()), toolExecution.tool)
            .limit(MOST_TOOLS);
          const is = (name: string) => countOf(sql`${approval.status} = ${name}`);
          const [approvals] = await tx
            .select({
              approved: is('APPROVED'),
              rejected: is('REJECTED'),
              expired: is('EXPIRED'),
              cancelled: is('CANCELLED'),
              pending: is('PENDING'),
              medianDecisionMs: percentile(
                0.5,
                between(sql`${approval.createdAt}`, sql`${approval.decidedAt}`),
                sql`${approval.decidedAt} is not null`,
              ),
            })
            .from(approval)
            .innerJoin(agentExecution, eq(agentExecution.id, approval.executionId))
            .where(and(gte(approval.createdAt, since), chosen));
          const isFailed = sql`${usageRecord.error} is not null`;
          const models = await tx
            .select({
              model: usageRecord.model,
              calls: count(),
              failed: countOf(isFailed),
              error: sql<string | null>`mode() within group (order by ${usageRecord.error})`,
              medianMs: percentile(0.5, sql`${usageRecord.durationMs}`, sql`not ${isFailed}`),
              p95Ms: percentile(0.95, sql`${usageRecord.durationMs}`, sql`not ${isFailed}`),
            })
            .from(usageRecord)
            .innerJoin(agentExecution, eq(agentExecution.id, usageRecord.executionId))
            .where(
              and(inPeriod, provider === undefined ? undefined : sql`${providerOf} = ${provider}`),
            )
            .groupBy(usageRecord.model)
            .orderBy(desc(count()), usageRecord.model)
            .limit(MOST_MODELS);
          const costs = await tx
            .select({
              agentId: agentExecution.agentId,
              usd: sql<
                number | null
              >`case when bool_or(${usageRecord.costMicroUsd} is null) then null else sum(${usageRecord.costMicroUsd}) / 1000000.0 end`.mapWith(
                (value: unknown) => (value === null ? null : Number(value)),
              ),
            })
            .from(usageRecord)
            .innerJoin(agentExecution, eq(agentExecution.id, usageRecord.executionId))
            .where(and(inPeriod, isNotNull(agentExecution.finishedAt)))
            .groupBy(agentExecution.agentId);
          const waiting = await tx
            .select({
              agentId: agentExecution.agentId,
              queued: countOf(sql`${status} = 'QUEUED'`),
              oldestQueuedMs:
                sql`max(extract(epoch from now() - ${agentExecution.queuedAt}) * 1000) filter (where ${status} = 'QUEUED')`.mapWith(
                  toMs,
                ),
              running: countOf(sql`${status} = 'RUNNING'`),
              lost: countOf(
                sql`${status} = 'RUNNING' and ${agentExecution.leaseExpiresAt} < now()`,
              ),
            })
            .from(agentExecution)
            .where(and(inArray(status, ['QUEUED', 'RUNNING']), chosen))
            .groupBy(agentExecution.agentId);
          const usedAgents = await tx
            .selectDistinct({ id: agentExecution.agentId })
            .from(agentExecution)
            .where(and(started, visible))
            .orderBy(agentExecution.agentId);
          const usedProviders = await tx
            .selectDistinct({ name: providerOf })
            .from(usageRecord)
            .innerJoin(agentExecution, eq(agentExecution.id, usageRecord.executionId))
            .where(and(started, visible))
            .orderBy(sql`1`);

          const hidden = hiddenFrom(agents, tenant.role);
          const costOf = (id: string, completed: number) => {
            const cost = costs.find((row) => row.agentId === id);
            // An agent that asked no model cost nothing.
            const usd = cost ? cost.usd : 0;
            return completed > 0 && usd !== null ? usd / completed : null;
          };
          return {
            data: {
              since: since.toISOString(),
              hidden: hidden.length > 0,
              filters: {
                agents: usedAgents.map(({ id }) => id),
                providers: usedProviders.map(({ name }) => name),
              },
              now: [...agents.keys()]
                .filter((id) => !hidden.includes(id) && (agentId === undefined || id === agentId))
                .map((id) => {
                  const theirs = present?.filter((worker) => worker.agents.includes(id));
                  const own = waiting.find((row) => row.agentId === id);
                  return {
                    agentId: id,
                    workers: theirs?.length ?? null,
                    places: theirs?.reduce((all, { places }) => all + places, 0) ?? null,
                    queued: own?.queued ?? 0,
                    oldestQueuedMs: own?.oldestQueuedMs ?? null,
                    running: own?.running ?? 0,
                    lost: own?.lost ?? 0,
                  };
                }),
              agents: byAgent.map((row) => ({
                ...row,
                costPerCompletedUsd: costOf(row.agentId, row.completed),
              })),
              failures: failures.map((row) => ({ ...row, lastAt: row.lastAt.toISOString() })),
              tools,
              models,
              approvals: approvals!,
            },
          };
        });
      },
    );
  };
