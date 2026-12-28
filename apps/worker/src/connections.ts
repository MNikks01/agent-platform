import type { IntegrationKind } from '@platform/contracts';
import type { Database } from '@platform/database';
import { checkAndRecord, type CheckOptions } from '@platform/integrations';
import type { Logger } from '@platform/observability';
import { sql } from 'drizzle-orm';

/** Checks at once, and in one round of claims. */
const BATCH = 10;
/** The tables of connections ask for the workspace only. This is nobody's id. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** Checks every connection whose turn it is. Several workers share them. */
export async function checkConnections(
  db: Database,
  options: CheckOptions & { stop: AbortSignal },
  log: Pick<Logger, 'error'>,
): Promise<void> {
  while (!options.stop.aborted) {
    const { rows } = await db.execute<{ workspace: string; system: IntegrationKind }>(
      sql`select * from claim_connection_checks(${BATCH})`,
    );
    await Promise.all(
      rows.map(({ workspace: workspaceId, system: kind }) =>
        checkAndRecord(db, { userId: NOBODY, workspaceId }, kind, options).catch((err: unknown) =>
          // Such as a credential that no key opens. The others go on.
          log.error({ err, workspaceId, kind }, 'connection not checked'),
        ),
      ),
    );
    if (rows.length < BATCH) return;
  }
}
