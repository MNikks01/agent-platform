import { ToolError } from '@platform/agent-runtime';
import type { EarlierReport } from '@platform/agents/devops';
import type { PastIncident, Reports } from '@platform/agents/incident-response';
import type { PastReview, PastReviews } from '@platform/agents/security-analyst';
import { schema, withContext, type Database } from '@platform/database';
import { and, desc, eq, sql } from 'drizzle-orm';

const NAMES = {
  'incident-response': 'Incident Response',
  'deep-research': 'Deep Research',
  devops: 'DevOps',
  'security-analyst': 'Security Analyst',
};
type Id = keyof typeof NAMES;

/** Reads finished runs. Row-level security keeps them to the workspace. */
export function createReportSource(
  db: Database,
): Reports & { devops: EarlierReport; research: EarlierReport; reviews: PastReviews } {
  const { agentExecution } = schema;
  const { output } = agentExecution;
  const finished = (workspaceId: string, agentId: Id) =>
    and(
      eq(agentExecution.workspaceId, workspaceId),
      eq(agentExecution.agentId, agentId),
      eq(agentExecution.status, 'COMPLETED'),
    );
  const readerOf =
    (agentId: Id): EarlierReport =>
    async (executionId, { workspaceId, userId }) => {
      const [run] = await withContext(db, { workspaceId, userId }, (tx) =>
        tx
          .select({ output })
          .from(agentExecution)
          .where(and(finished(workspaceId, agentId), eq(agentExecution.id, executionId))),
      );
      if (run) return run.output;
      throw new ToolError(
        'NOT_FOUND',
        `There is no finished ${NAMES[agentId]} run with that id in this workspace`,
      );
    };
  return {
    read: readerOf('incident-response'),
    devops: readerOf('devops'),
    research: readerOf('deep-research'),
    // Without the events behind them, which can be many.
    reviews: (max, { workspaceId, userId }) =>
      withContext(db, { workspaceId, userId }, (tx) =>
        tx
          .select({
            executionId: agentExecution.id,
            from: sql<string>`${output}#>>'{window,from}'`,
            to: sql<string>`${output}#>>'{window,to}'`,
            incidents: sql<PastReview['incidents']>`${output}->'incidents'`,
          })
          .from(agentExecution)
          .where(finished(workspaceId, 'security-analyst'))
          .orderBy(desc(agentExecution.id))
          .limit(max),
      ),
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
          .where(and(finished(workspaceId, 'incident-response'), sql`not ${output} ? 'check'`))
          .orderBy(desc(agentExecution.id))
          .limit(max),
      ),
  };
}
