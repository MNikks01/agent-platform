import {
  hashOf,
  schema,
  signSeal,
  withContext,
  type Database,
  type SealProof,
} from '@platform/database';
import type { Logger } from '@platform/observability';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { KeyObject } from 'node:crypto';

const { auditSeal } = schema;

/** Entries of one workspace in one seal. The rest follows in the next round. */
const MAX_SEALED = 5_000;
/** Seals signed and copied in one round. */
const MAX_COMPLETED = 200;
/** The audit tables ask for the workspace only. This is nobody's id. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

export interface AuditArchive {
  /** Writes the copy once. Throws if another one stands in its place. */
  store: (seal: SealProof) => Promise<void>;
}
export interface AuditProtection {
  key: KeyObject;
  archive?: AuditArchive;
}

/**
 * Seals new entries of the audit logs. The log lines are part of the protection: whoever changes the
 * database and computes every hash again does not change what was logged elsewhere.
 */
export async function sealAuditLogs(db: Database, log: Pick<Logger, 'info'>): Promise<void> {
  const { rows } = await db.execute<{ workspace: string; seal_number: number; seal_hash: string }>(
    sql`select * from seal_audit_log(${MAX_SEALED})`,
  );
  for (const { workspace, seal_number, seal_hash } of rows) {
    const fingerprint = `${seal_number}-${seal_hash}`;
    log.info({ workspaceId: workspace, fingerprint }, 'audit log sealed');
  }
}

/**
 * Signs seals, and copies them with their entries. Everything can be repeated: a signature always comes
 * out the same, and a copy that exists is compared. A seal that does not fit its entries is never signed.
 */
export async function completeAuditSeals(
  db: Database,
  { key, archive }: AuditProtection,
  log: Pick<Logger, 'error'>,
): Promise<void> {
  const { rows } = await db.execute<{ workspace: string; seal_number: number }>(
    sql`select * from open_audit_seals(${archive !== undefined}, ${MAX_COMPLETED})`,
  );
  for (const { workspace: workspaceId, seal_number: number } of rows) {
    try {
      const seal = await readSeal(db, workspaceId, number);
      // Its workspace was deleted meanwhile.
      if (!seal) continue;
      if (hashOf(seal) !== seal.hash) throw new Error('The seal does not fit its entries');
      const signed = { ...seal, signature: seal.signature ?? signSeal(seal, key) };
      await archive?.store(signed);
      await db.execute(
        sql`select complete_audit_seal(${workspaceId}, ${number}, ${signed.signature}, ${archive !== undefined})`,
      );
    } catch (err) {
      // The others must not wait for it.
      log.error({ err, workspaceId, number }, 'audit seal was not completed');
    }
  }
}

function readSeal(
  db: Database,
  workspaceId: string,
  number: number,
): Promise<SealProof | undefined> {
  return withContext(db, { userId: NOBODY, workspaceId }, async (tx) => {
    const seals = await tx
      .select()
      .from(auditSeal)
      .where(
        and(
          eq(auditSeal.workspaceId, workspaceId),
          inArray(auditSeal.number, [number - 1, number]),
        ),
      );
    const seal = seals.find((row) => row.number === number);
    if (!seal) return undefined;
    const { rows } = await tx.execute<{ text: string }>(
      sql`select audit_text(l) as text from audit_log l
          where l.workspace_id = ${workspaceId} and l.seal = ${number} order by l.id`,
    );
    return {
      workspaceId,
      number,
      previous: seals.find((row) => row.number === number - 1)?.hash ?? '',
      hash: seal.hash,
      signature: seal.signature,
      entries: rows.map(({ text }) => text),
    };
  });
}
