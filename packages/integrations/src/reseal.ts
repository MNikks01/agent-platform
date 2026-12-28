import { createDatabase, schema, type Database } from '@platform/database';
import { and, eq } from 'drizzle-orm';
import { contextOf } from './connections.ts';
import { createSecretBox, type SecretBox } from './secret-box.ts';

const { integration } = schema;

/**
 * Encrypts the credentials of all workspaces with the newest key, so that older keys can go. Needs the
 * owner of the database, because it crosses workspaces. Can be repeated, and while the platform runs.
 */
export async function resealConnections(db: Database, box: SecretBox) {
  const rows = await db.select().from(integration);
  const failed: { workspaceId: string; kind: string }[] = [];
  let resealed = 0;
  for (const { workspaceId, kind, url, sealedCredential } of rows) {
    if (box.isCurrent(sealedCredential)) continue;
    const context = contextOf(workspaceId, kind, url);
    let next: string;
    try {
      next = box.seal(box.open(sealedCredential, context), context);
    } catch {
      // Reported by the caller, without the reason, which says nothing more.
      failed.push({ workspaceId, kind });
      continue;
    }
    const { rowCount } = await db
      .update(integration)
      .set({ sealedCredential: next })
      .where(
        and(
          eq(integration.workspaceId, workspaceId),
          eq(integration.kind, kind),
          // Saved again meanwhile: that one is newer, and stays.
          eq(integration.sealedCredential, sealedCredential),
        ),
      );
    resealed += rowCount ?? 0;
  }
  return { total: rows.length, resealed, failed };
}

if (import.meta.main) {
  const { DATABASE_ADMIN_URL, ENCRYPTION_KEYS } = process.env;
  if (!DATABASE_ADMIN_URL || !ENCRYPTION_KEYS) {
    throw new Error('DATABASE_ADMIN_URL and ENCRYPTION_KEYS are required');
  }
  const database = createDatabase({
    url: DATABASE_ADMIN_URL,
    maxConnections: 1,
    onIdleError: (error) => process.stderr.write(`${error.message}\n`),
  });
  try {
    const { total, resealed, failed } = await resealConnections(
      database.db,
      createSecretBox(ENCRYPTION_KEYS),
    );
    for (const { workspaceId, kind } of failed) {
      process.stderr.write(`Cannot open ${kind} of workspace ${workspaceId} with any key\n`);
    }
    process.stdout.write(
      `${resealed} of ${total} connections encrypted again, ${failed.length} failed\n`,
    );
    process.exitCode = failed.length ? 1 : 0;
  } finally {
    await database.close();
  }
}
