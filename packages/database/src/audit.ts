import { sql } from 'drizzle-orm';
import type { Transaction } from './client.ts';
import { auditLog } from './schema.ts';

export type AuditAction =
  | 'workspace.created'
  | 'workspace.updated'
  | 'workspace.exported'
  | 'workspace.export_finished'
  | 'member.role_changed'
  | 'member.removed'
  | 'invitation.created'
  | 'invitation.revoked'
  | 'invitation.accepted'
  | 'execution.started'
  | 'execution.cancelled'
  | 'approval.approved'
  | 'approval.rejected'
  | 'approval.expired'
  | 'tool.executed'
  | 'tool.refused'
  | 'integration.connected'
  | 'integration.removed'
  | 'alerts.connected'
  | 'alerts.removed'
  | 'alerts.run_started'
  | 'agent.settings_changed';

/** What happens to accounts and whole workspaces. It belongs to no workspace a person can open. */
export type AccountAction =
  | 'account.signed_in'
  | 'account.sign_in_failed'
  | 'account.second_factor_asked'
  | 'account.two_factor_enabled'
  | 'account.two_factor_disabled'
  | 'account.recovery_codes_renewed'
  | 'account.password_changed'
  | 'account.password_reset'
  | 'account.deleted'
  | 'workspace.deleted';

/** The workspace without members that migration 0019 made for these events. */
export const ACCOUNT_LOG = '00000000-0000-0000-0000-000000000000';

export interface AuditEntry {
  workspaceId: string;
  actorUserId: string;
  action: AuditAction;
  target: [
    type: 'workspace' | 'user' | 'invitation' | 'execution' | 'approval' | 'integration' | 'agent',
    id: string,
  ];
  metadata?: Record<string, unknown>;
  /** The HTTP request, or the execution id for work a worker did. */
  requestId: string;
}

/** Writes in the caller's transaction: a change and its audit entry commit together or not at all. */
export async function writeAudit(
  tx: Transaction,
  entry: Omit<AuditEntry, 'action'> & { action: AuditAction | AccountAction },
): Promise<void> {
  const { target, metadata = {}, ...rest } = entry;
  await tx
    .insert(auditLog)
    .values({ ...rest, targetType: target[0], targetId: target[1], metadata });
}

/** Call it last: from here on, the transaction sees the log of accounts and no workspace. */
export async function writeAccountEvent(
  tx: Transaction,
  entry: Omit<AuditEntry, 'action' | 'workspaceId'> & { action: AccountAction },
): Promise<void> {
  await tx.execute(sql`select set_config('app.workspace_id', ${ACCOUNT_LOG}, true)`);
  await writeAudit(tx, { ...entry, workspaceId: ACCOUNT_LOG });
}
