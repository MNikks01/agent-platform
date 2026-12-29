import type { EventType, ExecutionStatus, Role } from '@platform/contracts';
import { schema, type Transaction } from '@platform/database';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { isFinished } from './lifecycle.ts';

export type Failure = schema.Failure;

const { agentExecution, approval, executionEvent, user, workspace, workspaceMember } = schema;
export type Execution = typeof agentExecution.$inferSelect;

/** Enough to find a run and open its workspace context. This is all that travels through Redis. */
export interface ExecutionRef {
  executionId: string;
  workspaceId: string;
  userId: string;
}
export interface NewEvent {
  type: EventType;
  payload?: Record<string, unknown>;
}

/**
 * Updates a run and appends events, or returns undefined if the run is not in an expected status or
 * no longer belongs to this worker. The row lock gives events a gapless order.
 */
export async function updateExecution(
  tx: Transaction,
  ref: ExecutionRef,
  change: {
    from: ExecutionStatus[];
    to?: ExecutionStatus;
    /** Only succeed while this worker holds the lease. */
    lease?: string;
    set?: Partial<Record<keyof Execution, unknown>>;
    events: NewEvent[];
  },
): Promise<Execution | undefined> {
  const { to, events } = change;
  const leaving = to !== undefined && to !== 'RUNNING';
  const rows = await tx
    .update(agentExecution)
    .set({
      ...(to && { status: to }),
      ...(leaving && { leaseOwner: null, leaseExpiresAt: null }),
      ...(to === 'QUEUED' && {
        queuedAt: sql`now()`,
        queueGeneration: sql`${agentExecution.queueGeneration} + 1`,
      }),
      ...(to && isFinished(to) && { finishedAt: sql`now()` }),
      lastSequence: sql`${agentExecution.lastSequence} + ${events.length}`,
      ...(change.set as Partial<Execution>),
    })
    .where(
      and(
        eq(agentExecution.id, ref.executionId),
        inArray(agentExecution.status, change.from),
        change.lease ? eq(agentExecution.leaseOwner, change.lease) : undefined,
      ),
    )
    .returning();
  const row = rows[0];
  if (!row) return undefined;
  if (events.length) {
    await tx.insert(executionEvent).values(
      events.map((event, i) => ({
        executionId: ref.executionId,
        workspaceId: ref.workspaceId,
        sequence: row.lastSequence - events.length + 1 + i,
        type: event.type,
        payload: event.payload ?? {},
      })),
    );
  }
  if (to && isFinished(to)) {
    if (row.parentExecutionId) await wake(tx, { ...ref, executionId: row.parentExecutionId });
    await tx
      .update(approval)
      .set({ status: 'CANCELLED' })
      .where(and(eq(approval.executionId, ref.executionId), eq(approval.status, 'PENDING')));
  }
  return row;
}

/**
 * A run that ends wakes the one that waits for it, in the same transaction. The lock comes first: the
 * other run may be about to pause, and an update alone would not see that.
 */
async function wake(tx: Transaction, parent: ExecutionRef): Promise<void> {
  await lockExecution(tx, parent.executionId);
  await updateExecution(tx, parent, {
    from: ['WAITING_FOR_AGENT'],
    to: 'QUEUED',
    events: [{ type: 'execution.queued' }],
  });
}

/** What a run used of models, with every run made for it. Unknown prices count as 0. */
export async function familyUsage(
  tx: Transaction,
  executionId: string,
): Promise<{ usd: number; tokens: number }> {
  const { rows } = await tx.execute<{ micro_usd: string; tokens: string }>(sql`
    with recursive family as (
      select id from agent_execution where id = ${executionId}
      union all
      select e.id from agent_execution e join family f on e.parent_execution_id = f.id
    )
    select coalesce(sum(cost_micro_usd), 0) as micro_usd,
           coalesce(sum(input_tokens + output_tokens) filter (where not is_estimate), 0) as tokens
    from usage_record where execution_id in (select id from family)`);
  return { usd: Number(rows[0]!.micro_usd) / 1_000_000, tokens: Number(rows[0]!.tokens) };
}

export async function lockExecution(tx: Transaction, id: string): Promise<Execution | undefined> {
  const rows = await tx
    .select()
    .from(agentExecution)
    .where(eq(agentExecution.id, id))
    .for('update');
  return rows[0];
}

/** The person's role now, not when the run began. */
export async function currentRole(
  tx: Transaction,
  workspaceId: string,
  userId: string,
): Promise<Role | undefined> {
  const rows = await tx
    .select({ role: workspaceMember.role })
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)));
  return rows[0]?.role;
}

/** Why the workspace's own rules forbid this person to approve, if they do. Its role is checked apart. */
export async function approvalProblem(
  tx: Transaction,
  {
    workspaceId,
    approver,
    requestedBy,
  }: Record<'workspaceId' | 'approver' | 'requestedBy', string>,
): Promise<string | undefined> {
  const [rules] = await tx
    .select({
      own: workspace.allowSelfApproval,
      needsFactor: workspace.approvalNeedsSecondFactor,
      hasFactor: user.twoFactorEnabled,
    })
    .from(workspace)
    .innerJoin(user, eq(user.id, approver))
    .where(eq(workspace.id, workspaceId));
  if (!rules) return 'The approver is not known';
  if (approver === requestedBy && !rules.own) return 'Someone else must approve this request';
  if (rules.needsFactor && !rules.hasFactor) {
    return 'This workspace needs a second factor for approvals. Turn it on in your account first';
  }
  return undefined;
}
