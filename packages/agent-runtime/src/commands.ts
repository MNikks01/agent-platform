import { AppError, roleHasPermission } from '@platform/contracts';
import { schema, withContext, writeAudit, type Database } from '@platform/database';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { Agent } from './agent.ts';
import { findSettings } from './settings.ts';
import { canonicalJson, sha256, storable } from './json.ts';
import { insertExecution, type Caller } from './start.ts';
import {
  currentRole,
  lockExecution,
  updateExecution,
  type Execution,
  type ExecutionRef,
} from './store.ts';

const { agentExecution, approval, workspace } = schema;

/** What people do to runs. Each returns what must be queued; the caller queues it after commit. */

export async function createExecution(
  db: Database,
  caller: Caller,
  request: {
    agent: Agent;
    /** Already parsed by the agent's input schema. */
    input: unknown;
    idempotencyKey?: string | undefined;
    maxActivePerWorkspace: number;
  },
): Promise<{ execution: Execution; created: boolean }> {
  const { agent, idempotencyKey } = request;
  const input = storable(request.input);
  const { userId, workspaceId } = caller;
  const requestHash = sha256(canonicalJson([agent.id, input]));
  return withContext(db, caller, async (tx) => {
    // Serialises starts per workspace, so the limit below and the idempotency check cannot race.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`start:${workspaceId}`}, 0))`,
    );
    if (idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(agentExecution)
        .where(
          and(
            eq(agentExecution.workspaceId, workspaceId),
            eq(agentExecution.initiatedBy, userId),
            eq(agentExecution.idempotencyKey, idempotencyKey),
          ),
        );
      if (existing && existing.requestHash !== requestHash) {
        throw new AppError('CONFLICT', 'This idempotency key was used for a different request');
      }
      if (existing) return { execution: existing, created: false };
    }
    const [active] = await tx
      .select({ total: count() })
      .from(agentExecution)
      .where(
        and(
          eq(agentExecution.workspaceId, workspaceId),
          isNull(agentExecution.finishedAt),
          // Runs that agents ask for are limited per asking run.
          isNull(agentExecution.parentExecutionId),
        ),
      );
    if (active!.total >= request.maxActivePerWorkspace) {
      throw new AppError('CONFLICT', 'Too many runs are active in this workspace');
    }
    const settings = await findSettings(tx, workspaceId, agent.id);
    if (settings?.enabled === false) {
      throw new AppError('CONFLICT', `${agent.name} is turned off in this workspace`);
    }
    const execution = await insertExecution(tx, caller, {
      agent,
      input,
      settings,
      requestHash,
      idempotencyKey,
    });
    return { execution, created: true };
  });
}

/** A run nobody is working on ends at once. A running one is told to stop. */
export async function cancelExecution(
  db: Database,
  caller: Caller,
  executionId: string,
): Promise<Execution> {
  return withContext(db, caller, async (tx) => {
    const current = await lockExecution(tx, executionId);
    if (!current) throw new AppError('NOT_FOUND', 'Execution not found');
    if (current.finishedAt) throw new AppError('CONFLICT', 'This run has already finished');
    if (current.cancelRequestedAt) return current;
    const running = current.status === 'RUNNING';
    const ref = { executionId, workspaceId: caller.workspaceId, userId: caller.userId };
    const by = { by: caller.userId };
    const row = await updateExecution(tx, ref, {
      from: [current.status],
      ...(!running && { to: 'CANCELLED' }),
      set: { cancelRequestedAt: new Date() },
      events: [
        { type: running ? 'execution.cancel_requested' : 'execution.cancelled', payload: by },
      ],
    });
    await writeAudit(tx, {
      ...caller,
      actorUserId: caller.userId,
      action: 'execution.cancelled',
      target: ['execution', executionId],
    });
    return row!;
  });
}

export async function decideApproval(
  db: Database,
  caller: Caller,
  approvalId: string,
  decision: { decision: 'approve' | 'reject'; comment?: string | undefined },
): Promise<{ approval: typeof approval.$inferSelect; resume: Execution | undefined }> {
  const approve = decision.decision === 'approve';
  return withContext(db, caller, async (tx) => {
    const [found] = await tx.select().from(approval).where(eq(approval.id, approvalId));
    if (!found) throw new AppError('NOT_FOUND', 'Approval not found');
    // The run first, then the approval: the worker locks in the same order.
    await lockExecution(tx, found.executionId);
    const [request] = await tx
      .select()
      .from(approval)
      .where(eq(approval.id, approvalId))
      .for('update');
    if (request!.status !== 'PENDING') {
      throw new AppError('CONFLICT', `This request is already ${request!.status.toLowerCase()}`);
    }
    if (request!.expiresAt <= new Date())
      throw new AppError('CONFLICT', 'This request has expired');

    const role = await currentRole(tx, caller.workspaceId, caller.userId);
    if (!role || !roleHasPermission(role, 'approval:decide')) {
      throw new AppError('FORBIDDEN', 'Your role cannot decide approvals');
    }
    if (approve) {
      if (!roleHasPermission(role, request!.requiredPermission)) {
        throw new AppError('FORBIDDEN', 'You cannot approve what your own role may not do');
      }
      const [settings] = await tx
        .select({ allowed: workspace.allowSelfApproval })
        .from(workspace)
        .where(eq(workspace.id, caller.workspaceId));
      if (request!.requestedBy === caller.userId && !settings!.allowed) {
        throw new AppError('FORBIDDEN', 'Someone else must approve this request');
      }
    }
    const [decided] = await tx
      .update(approval)
      .set({
        status: approve ? 'APPROVED' : 'REJECTED',
        decidedBy: caller.userId,
        decidedAt: new Date(),
        comment: decision.comment ?? null,
      })
      .where(eq(approval.id, approvalId))
      .returning();
    const ref: ExecutionRef = {
      executionId: request!.executionId,
      workspaceId: caller.workspaceId,
      userId: request!.requestedBy,
    };
    const event = {
      type: 'approval.decided' as const,
      payload: { approvalId, decision: decided!.status, by: caller.userId },
    };
    const resume = await updateExecution(tx, ref, {
      from: ['WAITING_FOR_APPROVAL'],
      to: 'QUEUED',
      events: [event, { type: 'execution.queued' }],
    });
    // Still running means the worker has yet to pause. It will see the decision when it does.
    if (!resume) await updateExecution(tx, ref, { from: ['RUNNING', 'QUEUED'], events: [event] });
    await writeAudit(tx, {
      ...caller,
      actorUserId: caller.userId,
      action: approve ? 'approval.approved' : 'approval.rejected',
      target: ['approval', approvalId],
      metadata: { tool: request!.tool, target: request!.target, hash: request!.operationHash },
    });
    return { approval: decided!, resume };
  });
}
