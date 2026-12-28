import { hiddenFrom, type AgentRegistry } from '@platform/agent-runtime';
import { dataOf, performanceQuery, performanceSummary, workspaceParams } from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import { and, count, desc, eq, gte, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { tenantOf } from '../common/access.ts';
import { visibleTo } from './executions.ts';

const { agentExecution, approval, toolExecution } = schema;

const DAY_MS = 24 * 60 * 60 * 1000;
const MOST_FAILURES = 20;
const MOST_TOOLS = 50;

const toMs = (value: unknown) => (value === null ? null : Math.round(Number(value)));
/** Null when no row counts. */
const percentile = (share: number, value: SQL, where: SQL) =>
  sql`percentile_cont(${sql.raw(String(share))}) within group (order by ${value}) filter (where ${where})`.mapWith(
    toMs,
  );
const between = (from: SQL, until: SQL) => sql`(extract(epoch from ${until} - ${from}) * 1000)`;
const countOf = (where: SQL) => sql`count(*) filter (where ${where})`.mapWith(Number);

export const performanceRoutes =
  (db: Database, agents: AgentRegistry): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/performance',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          description: 'How long runs and tools took, what failed, and how approvals went.',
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
        const inPeriod = and(gte(agentExecution.createdAt, since), visible);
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
              calls: count(),
              failed: countOf(sql`${toolExecution.status} in ('FAILED', 'UNKNOWN')`),
              medianMs: percentile(0.5, callMs, isTimed),
              p95Ms: percentile(0.95, callMs, isTimed),
            })
            .from(toolExecution)
            .innerJoin(agentExecution, eq(agentExecution.id, toolExecution.executionId))
            .where(and(inPeriod, isNotNull(toolExecution.startedAt)))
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
            .where(and(gte(approval.createdAt, since), visible));
          return {
            data: {
              since: since.toISOString(),
              hidden: hiddenFrom(agents, tenant.role).length > 0,
              agents: byAgent,
              failures: failures.map((row) => ({ ...row, lastAt: row.lastAt.toISOString() })),
              tools,
              approvals: approvals!,
            },
          };
        });
      },
    );
  };
