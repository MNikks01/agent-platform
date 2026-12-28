import { schema, writeAudit, type Transaction } from '@platform/database';
import type { Agent } from './agent.ts';
import { storable } from './json.ts';
import type { Settings } from './settings.ts';
import type { Execution } from './store.ts';

const { agentExecution, executionEvent } = schema;

export interface Caller {
  userId: string;
  workspaceId: string;
  requestId: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Saves a new run with its first event and its audit entry. Whether it may start is settled before. */
export async function insertExecution(
  tx: Transaction,
  caller: Caller,
  start: {
    agent: Agent;
    /** Parsed by the agent's input schema, and plain JSON. */
    input: unknown;
    settings: Settings | undefined;
    requestHash: string;
    idempotencyKey?: string | undefined;
    /** Set when another run asked for this one. */
    handoff?: Pick<
      Execution,
      | 'parentExecutionId'
      | 'handoffCallId'
      | 'handoffDeadline'
      | 'maxTokens'
      | 'maxCostUsd'
      | 'maxMode'
    >;
  },
): Promise<Execution> {
  const { agent, input, settings, requestHash, idempotencyKey, handoff } = start;
  const { workspaceId, userId } = caller;
  const applied =
    settings?.model && isObject(input) && 'model' in input
      ? { ...input, model: settings.model }
      : input;
  const { next, state } = agent.start(applied);
  const [execution] = await tx
    .insert(agentExecution)
    .values({
      workspaceId,
      initiatedBy: userId,
      agentId: agent.id,
      agentVersion: agent.version,
      settingsVersion: settings?.version ?? 0,
      input: applied,
      currentStep: next,
      state: storable(state),
      lastSequence: 1,
      idempotencyKey,
      requestHash,
      ...handoff,
    })
    .returning();
  await tx.insert(executionEvent).values({
    executionId: execution!.id,
    workspaceId,
    sequence: 1,
    type: 'execution.queued',
  });
  await writeAudit(tx, {
    ...caller,
    actorUserId: userId,
    action: 'execution.started',
    target: ['execution', execution!.id],
    metadata: {
      agent: agent.id,
      version: agent.version,
      settings: settings?.version ?? 0,
      ...(handoff && { askedBy: handoff.parentExecutionId }),
    },
  });
  return execution!;
}
