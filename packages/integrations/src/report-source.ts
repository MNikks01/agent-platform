import { ToolError } from '@platform/agent-runtime';
import type { PastIncident, Reports } from '@platform/agents';
import { schema, withContext, type Database } from '@platform/database';
import { and, desc, eq, sql } from 'drizzle-orm';

/** Reads finished Incident Response runs. Row-level security keeps them to the workspace. */
export function createReportSource(db: Database): Reports {
  const { agentExecution } = schema;
  const { output } = agentExecution;
  const finished = (workspaceId: string) =>
    and(
      eq(agentExecution.workspaceId, workspaceId),
      eq(agentExecution.agentId, 'incident-response'),
      eq(agentExecution.status, 'COMPLETED'),
    );
  return {
    async read(executionId, { workspaceId, userId }) {
      const [run] = await withContext(db, { workspaceId, userId }, (tx) =>
        tx
          .select({ output })
          .from(agentExecution)
          .where(and(finished(workspaceId), eq(agentExecution.id, executionId))),
      );
      if (run) return run.output;
      throw new ToolError(
        'NOT_FOUND',
        'There is no finished Incident Response run with that id in this workspace',
      );
    },
    // The measurements stay in the database: fifty reports with them would be megabytes.
    recent: (max, { workspaceId, userId }) =>
      withContext(db, { workspaceId, userId }, (tx) =>
        tx
          .select({
            executionId: agentExecution.id,
            description: sql<string>`left(${output}->>'description', 300)`,
            from: sql<string>`${output}#>>'{window,from}'`,
            to: sql<string>`${output}#>>'{window,to}'`,
            signals: sql<
              PastIncident['signals']
            >`jsonb_path_query_array(${output}, '$.evidence[*] ? (@.kind != "change" && @.state != "normal").title')`,
            cause: sql<
              string | null
            >`jsonb_path_query_first(${output}, '$.causes[*] ? (@.strength == "strong").statement') #>> '{}'`,
          })
          .from(agentExecution)
          // A later check of an incident is not another incident.
          .where(and(finished(workspaceId), sql`not ${output} ? 'check'`))
          .orderBy(desc(agentExecution.id))
          .limit(max),
      ),
  };
}
