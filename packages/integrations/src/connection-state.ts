import { ToolError } from '@platform/agent-runtime';
import type { IntegrationKind } from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { loadConnections } from './connections.ts';
import { checkConnection } from './monitoring.ts';
import type { SecretBox } from './secret-box.ts';

const { integration, integrationState } = schema;
const TIMEOUT_MS = 15_000;
const KEPT_DAYS = 90;

export interface CheckOptions {
  box: SecretBox;
  isInternal: (address: string) => boolean;
  /** Ends the check without a result. */
  stop?: AbortSignal;
}

/**
 * Asks a connected system one small question and keeps the answer: a period in which the connection
 * works, or does not, is one row. Undefined if the system is not connected, or the check was stopped.
 */
export async function checkAndRecord(
  db: Database,
  context: { userId: string; workspaceId: string },
  kind: IntegrationKind,
  { box, isInternal, stop }: CheckOptions,
): Promise<{ ok: boolean; problem: string | null } | undefined> {
  const { workspaceId } = context;
  const isThis = and(eq(integration.workspaceId, workspaceId), eq(integration.kind, kind));
  const [saved, connection] = await withContext(db, context, async (tx) => [
    (await tx.select().from(integration).where(isThis).for('share'))[0],
    (await loadConnections(tx, box, workspaceId))[kind],
  ]);
  if (!saved || !connection) return undefined;

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = stop ? AbortSignal.any([timeout, stop]) : timeout;
  let problem: string | null = null;
  try {
    await checkConnection({ kind, workspaceId, connection, isInternal, signal });
  } catch (error) {
    if (stop?.aborted) return undefined;
    if (error instanceof ToolError) problem = error.message;
    else if (timeout.aborted) problem = 'It did not answer in time';
    else throw error;
  }

  const ok = problem === null;
  await withContext(db, context, async (tx) => {
    // The lock keeps two checks from opening the same period twice.
    const [now] = await tx.select().from(integration).where(isThis).for('update');
    // Replaced or removed meanwhile: the answer is about something else.
    if (now?.sealedCredential !== saved.sealedCredential) return;
    const ofThis = and(
      eq(integrationState.workspaceId, workspaceId),
      eq(integrationState.kind, kind),
    );
    const [last] = await tx
      .select()
      .from(integrationState)
      .where(ofThis)
      .orderBy(desc(integrationState.id))
      .limit(1);
    if (last?.ok === ok) {
      await tx
        .update(integrationState)
        .set({ problem, checkedAt: sql`now()` })
        .where(eq(integrationState.id, last.id));
      return;
    }
    await tx.insert(integrationState).values({ workspaceId, kind, ok, problem });
    await tx
      .delete(integrationState)
      .where(
        and(
          ofThis,
          lt(integrationState.checkedAt, sql`now() - make_interval(days => ${KEPT_DAYS})`),
        ),
      );
  });
  return { ok, problem };
}
