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
  | 'tool.executed'
  | 'tool.refused'
  | 'integration.connected'
  | 'integration.removed'
  | 'agent.settings_changed';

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
export async function writeAudit(tx: Transaction, entry: AuditEntry): Promise<void> {
  const { target, metadata = {}, ...rest } = entry;
  await tx
    .insert(auditLog)
    .values({ ...rest, targetType: target[0], targetId: target[1], metadata });
}
