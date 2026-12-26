import type { EventType, ExecutionStatus, Role } from '@platform/contracts';
import { schema, type Transaction } from '@platform/database';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { isFinished } from './lifecycle.ts';

export type Failure = schema.Failure;

const { agentExecution, approval, executionEvent, workspaceMember } = schema;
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
    await tx
      .update(approval)
      .set({ status: 'CANCELLED' })
      .where(and(eq(approval.executionId, ref.executionId), eq(approval.status, 'PENDING')));
  }
  return row;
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
