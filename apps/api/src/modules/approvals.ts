import { decideApproval } from '@platform/agent-runtime';
import {
  approval as approvalSchema,
  approvalDecision,
  approvalParams,
  APPROVAL_STATUSES,
  dataOf,
  pageOf,
  pageQuery,
  workspaceParams,
} from '@platform/contracts';
import { schema, withContext } from '@platform/database';
import { and, desc, eq, getTableColumns, lt } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import { announce, callerOf, visibleTo, type RuntimeDependencies } from './executions.ts';

const { agentExecution, approval } = schema;

const present = (row: typeof approval.$inferSelect) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
  consumedAt: row.consumedAt?.toISOString() ?? null,
});

export const approvalRoutes =
  (deps: RuntimeDependencies): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      '/workspaces/:workspaceId/approvals',
      {
        config: { access: 'approval:read' },
        schema: {
          tags: ['Approvals'],
          params: workspaceParams,
          querystring: pageQuery.extend({
            status: z.enum(APPROVAL_STATUSES).optional(),
            executionId: z.uuid().optional(),
          }),
          response: { 200: pageOf(approvalSchema) },
        },
      },
      async (request) => {
        const { cursor, limit, status, executionId } = request.query;
        const rows = await withContext(deps.db, tenantOf(request), (tx) =>
          tx
            .select(getTableColumns(approval))
            .from(approval)
            .innerJoin(agentExecution, eq(agentExecution.id, approval.executionId))
            .where(
              and(
                visibleTo(deps.agents, tenantOf(request).role),
                status ? eq(approval.status, status) : undefined,
                executionId ? eq(approval.executionId, executionId) : undefined,
                cursor ? lt(approval.id, cursor) : undefined,
              ),
            )
            .orderBy(desc(approval.id))
            .limit(limit + 1),
        );
        const page = rows.slice(0, limit);
        return {
          data: page.map(present),
          nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
        };
      },
    );

    app.post(
      '/workspaces/:workspaceId/approvals/:approvalId/decision',
      {
        config: { access: 'approval:decide' },
        schema: {
          tags: ['Approvals'],
          description: 'Approves or rejects one operation with exactly the parameters shown.',
          params: approvalParams,
          body: approvalDecision,
          response: { 200: dataOf(approvalSchema) },
        },
      },
      async (request) => {
        const { approvalId } = request.params;
        const decided = await decideApproval(deps.db, callerOf(request), approvalId, request.body);
        if (decided.resume) await announce(deps, decided.resume);
        return { data: present(decided.approval) };
      },
    );
  };
