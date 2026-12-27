import { ToolError } from '@platform/agent-runtime';
import type { Reports } from '@platform/agents';
import { schema, withContext, type Database } from '@platform/database';
import { and, eq } from 'drizzle-orm';

/** Reads the report of a finished Incident Response run. Row-level security keeps it to the workspace. */
export function createReportSource(db: Database): Reports {
  const { agentExecution } = schema;
  return async (executionId, { workspaceId, userId }) => {
    const [run] = await withContext(db, { workspaceId, userId }, (tx) =>
      tx
        .select({ output: agentExecution.output })
        .from(agentExecution)
        .where(
          and(
            eq(agentExecution.id, executionId),
            eq(agentExecution.workspaceId, workspaceId),
            eq(agentExecution.agentId, 'incident-response'),
            eq(agentExecution.status, 'COMPLETED'),
          ),
        ),
    );
    if (run) return run.output;
    throw new ToolError(
      'NOT_FOUND',
      'There is no finished Incident Response run with that id in this workspace',
    );
  };
}
