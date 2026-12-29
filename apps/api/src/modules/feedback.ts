import type { AgentRegistry } from '@platform/agent-runtime';
import {
  AppError,
  dataOf,
  executionParams,
  feedback as feedbackSchema,
  feedbackInput,
  feedbackQuery,
  feedbackSummary,
  workspaceParams,
  type FeedbackProblem,
} from '@platform/contracts';
import { schema, withContext, type Database, type Transaction } from '@platform/database';
import { and, avg, count, desc, eq, gte, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import { visibleTo } from './executions.ts';

const { agentExecution, feedback, user } = schema;
const DAY_MS = 24 * 60 * 60 * 1000;
const NEWEST = 30;

const read = (tx: Transaction) =>
  tx
    .select({ feedback, userName: user.name })
    .from(feedback)
    .innerJoin(user, eq(user.id, feedback.userId))
    .innerJoin(agentExecution, eq(agentExecution.id, feedback.executionId))
    .$dynamic();
const present = (
  { feedback: row, userName }: Awaited<ReturnType<typeof read>>[number],
  reader: string,
) => ({
  ...row,
  userName,
  mine: row.userId === reader,
  updatedAt: row.updatedAt.toISOString(),
});

/**
 * What people think of reports. It is kept for people to read and never reaches a model or a prompt:
 * changing an agent because of it is a decision somebody makes and tests.
 */
export const feedbackRoutes =
  (db: Database, agents: AgentRegistry): FastifyPluginAsyncZod =>
  async (app) => {
    const path = '/workspaces/:workspaceId/executions/:executionId/feedback';
    app.get(
      path,
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Feedback'],
          params: executionParams,
          response: { 200: dataOf(z.array(feedbackSchema)) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { executionId } = request.params;
        const rows = await withContext(db, tenant, (tx) =>
          read(tx)
            .where(and(eq(feedback.executionId, executionId), visibleTo(agents, tenant.role)))
            .orderBy(desc(feedback.updatedAt)),
        );
        return { data: rows.map((row) => present(row, tenant.userId)) };
      },
    );

    app.put(
      path,
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Feedback'],
          description: 'Rates a report. Rating it again replaces your own earlier rating.',
          params: executionParams,
          body: feedbackInput,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { workspaceId, userId } = tenant;
        const { executionId } = request.params;
        await withContext(db, tenant, async (tx) => {
          const [run] = await tx
            .select()
            .from(agentExecution)
            .where(and(eq(agentExecution.id, executionId), visibleTo(agents, tenant.role)));
          if (!run) throw new AppError('NOT_FOUND', 'Execution not found');
          if (run.status !== 'COMPLETED') {
            throw new AppError('CONFLICT', 'Only a finished run has a report to rate');
          }
          const { agentId, agentVersion } = run;
          await tx
            .insert(feedback)
            .values({ workspaceId, executionId, userId, agentId, agentVersion, ...request.body })
            .onConflictDoUpdate({
              target: [feedback.executionId, feedback.userId],
              set: { ...request.body, updatedAt: sql`now()` },
            });
        });
        return reply.status(204).send(null);
      },
    );

    app.get(
      '/workspaces/:workspaceId/feedback',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Feedback'],
          description: 'Ratings of the last days by agent and version, and the newest ones.',
          params: workspaceParams,
          querystring: feedbackQuery,
          response: { 200: dataOf(feedbackSummary) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { days, agentId } = request.query;
        const today = Date.parse(new Date().toISOString().slice(0, 10));
        const since = new Date(today - (days - 1) * DAY_MS);
        const chosen = and(
          gte(agentExecution.createdAt, since),
          visibleTo(agents, tenant.role),
          agentId === undefined ? undefined : eq(agentExecution.agentId, agentId),
        );
        return withContext(db, tenant, async (tx) => {
          const version = [agentExecution.agentId, agentExecution.agentVersion] as const;
          const groups = await tx
            .select({
              agentId: agentExecution.agentId,
              agentVersion: agentExecution.agentVersion,
              reports: sql`count(distinct ${agentExecution.id})`.mapWith(Number),
              ratings: count(feedback.userId),
              helpful: sql`count(*) filter (where ${feedback.helpful})`.mapWith(Number),
              averageAccuracy: avg(feedback.accuracy).mapWith(Number),
              averageEvidence: avg(feedback.evidence).mapWith(Number),
            })
            .from(agentExecution)
            .leftJoin(feedback, eq(feedback.executionId, agentExecution.id))
            .where(and(chosen, eq(agentExecution.status, 'COMPLETED')))
            .groupBy(...version)
            // Ids grow with time, so the version that ran last comes first.
            .orderBy(agentExecution.agentId, sql`max(${agentExecution.id}::text) desc`);
          const problem = sql<FeedbackProblem>`unnest(${feedback.problems})`;
          const problems = await tx
            .select({
              agentId: agentExecution.agentId,
              agentVersion: agentExecution.agentVersion,
              problem,
              ratings: count(),
            })
            .from(feedback)
            .innerJoin(agentExecution, eq(agentExecution.id, feedback.executionId))
            .where(chosen)
            .groupBy(...version, sql`3`)
            .orderBy(desc(count()), sql`3`);
          const newest = await read(tx)
            .where(chosen)
            .orderBy(desc(feedback.updatedAt))
            .limit(NEWEST);
          return {
            data: {
              since: since.toISOString(),
              versions: groups.map((group) => ({
                ...group,
                problems: problems
                  .filter(
                    (row) =>
                      row.agentId === group.agentId && row.agentVersion === group.agentVersion,
                  )
                  .map(({ problem, ratings }) => ({ problem, ratings })),
              })),
              newest: newest.map((row) => present(row, tenant.userId)),
            },
          };
        });
      },
    );
  };
