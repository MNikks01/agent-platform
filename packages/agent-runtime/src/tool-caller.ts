import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import { decide, roleHasPermission } from '@platform/contracts';
import { schema, writeAudit, type Transaction } from '@platform/database';
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Agent, AgentRegistry, CallOptions, Limits } from './agent.ts';
import { RunError, RunStopped, toFailure, ToolError } from './errors.ts';
import { childOf, prepareHandoff, resultOf, startHandoff } from './handoff.ts';
import { operationHash, storable } from './json.ts';
import { isFinished } from './lifecycle.ts';
import { currentMode } from './settings.ts';
import {
  approvalProblem,
  currentRole,
  familyUsage,
  lockExecution,
  updateExecution,
  type Execution,
  type ExecutionRef,
  type NewEvent,
} from './store.ts';
import type { ToolDefinition } from './tool.ts';

const { agentExecution, approval, toolExecution } = schema;
type ToolRow = typeof toolExecution.$inferSelect;

const APPROVAL_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Refusals that say an agent reached for something it may not have. They go to the audit log too. */
const OVERREACH = ['TOOL_NOT_ALLOWED', 'PERMISSION_DENIED', 'MODE_FORBIDS'];

const tracer = trace.getTracer('agent-runtime');
const meter = metrics.getMeter('agent-runtime');
const callTime = meter.createHistogram('agent.tool.duration', { unit: 'ms' });
const refusals = meter.createCounter('agent.tool.refused');

export interface ToolCallerOptions {
  ref: ExecutionRef;
  lease: string;
  agent: Pick<Agent, 'id' | 'tools' | 'defaultMode'>;
  /** For handing over to another agent. */
  agents: AgentRegistry;
  limits: Limits;
  maxCostUsd: number | null;
  stepNumber: number;
  signal: AbortSignal;
  /** Throws once the step has met an error that ends the run, even if the agent caught it. */
  goOn: () => void;
  /** Runs a transaction in the run's workspace. */
  transaction: <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>;
}

/** What the first transaction decided. Returned rather than thrown, so that it commits. */
type Admission =
  | { kind: 'execute'; id: string }
  | { kind: 'replay'; output: unknown }
  /** Interrupted earlier. The outside system may know how it ended. */
  | { kind: 'ask'; id: string }
  | { kind: 'error'; error: ToolError | RunError | RunStopped };

const refuse = (error: ToolError | RunError | RunStopped): Admission => ({ kind: 'error', error });

/**
 * The only way from an agent to an effect. Admission checks, in order: the tool is on the agent's
 * list, the input fits, the run is still ours, the budget and rate allow it, the initiating person
 * may do it now, the mode of the agent allows it, and, where that needs it, a person approved exactly
 * this. A refusal is recorded like a call.
 */
export function createToolCaller(options: ToolCallerOptions) {
  const { ref, agent, limits, transaction } = options;
  let nextCall = 0;
  let free = limits.maxParallelTools;
  const waiting: (() => void)[] = [];

  async function withSlot<T>(work: () => Promise<T>): Promise<T> {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  }

  function call(name: string, rawInput: unknown, callOptions: CallOptions = {}): Promise<unknown> {
    // Numbered before anything is awaited, so parallel calls keep their order when repeated.
    const callKey = `${options.stepNumber}.${nextCall++}`;
    return withSlot(() => perform(callKey, name, rawInput, callOptions));
  }

  async function perform(
    callKey: string,
    name: string,
    rawInput: unknown,
    callOptions: CallOptions,
  ): Promise<unknown> {
    options.signal.throwIfAborted();
    options.goOn();
    const tool = agent.tools.find((candidate) => candidate.name === name);
    if (!tool) {
      // The name can come from a model, so it is kept short and out of the metrics.
      const wanted = storable(name.slice(0, 100));
      const error = new ToolError('TOOL_NOT_ALLOWED', `This agent has no tool "${wanted}"`);
      await transaction((tx) => recordRefusal(tx, wanted, error));
      throw error;
    }
    const parsed = tool.input.safeParse(rawInput);
    if (!parsed.success) {
      const error = new ToolError('INVALID_INPUT', describe(parsed.error));
      await transaction((tx) => recordRefusal(tx, tool.name, error));
      throw error;
    }
    const input = storable(parsed.data);
    const hash = operationHash(tool, input);

    const admission = await transaction((tx) => admit(tx, callKey, tool, input, hash, callOptions));
    if (admission.kind === 'error') throw admission.error;
    if (admission.kind === 'replay') return tool.output.parse(admission.output);
    if (admission.kind === 'ask') {
      return conclude(tool, input, admission.id, outcomeUnknown(tool));
    }
    return execute(tool, input, admission.id);
  }

  async function admit(
    tx: Transaction,
    callKey: string,
    tool: ToolDefinition,
    input: unknown,
    hash: string,
    callOptions: CallOptions,
  ): Promise<Admission> {
    const run = await lockExecution(tx, ref.executionId);
    if (run?.leaseOwner !== options.lease) return refuse(new RunStopped('lease_lost'));
    if (run.cancelRequestedAt) return refuse(new RunStopped('cancelled'));

    const [previous] = await tx
      .select()
      .from(toolExecution)
      .where(
        and(eq(toolExecution.executionId, ref.executionId), eq(toolExecution.callKey, callKey)),
      );
    if (previous) {
      if (previous.operationHash !== hash) {
        return refuse(
          new RunError(
            'STEP_NOT_REPEATABLE',
            `A repeated step made a different "${tool.name}" call`,
          ),
        );
      }
      const settled = await settle(tx, tool, previous);
      if (settled) return settled;
    }
    const forbid = async (error: ToolError | RunError) => {
      if (previous) await finish(tx, previous.id, tool, 'DENIED', { error: toFailure(error) });
      await recordRefusal(tx, tool.name, error, previous);
      return refuse(error);
    };
    const refusal = previous ? undefined : await checkBudget(tx, run, tool);
    if (refusal) return forbid(refusal);

    const role = await currentRole(tx, ref.workspaceId, ref.userId);
    if (!role || !roleHasPermission(role, tool.permission)) {
      return forbid(
        new RunError(
          'PERMISSION_DENIED',
          'The person who started this run lost the right to do this',
        ),
      );
    }

    const mode = await currentMode(tx, ref.workspaceId, agent, run);
    const verdict = decide(mode, tool);
    if (verdict === 'deny') {
      return forbid(
        new ToolError(
          'MODE_FORBIDS',
          mode === 'ASSISTED'
            ? `This agent prepares changes and leaves them to a person, so it may not use "${tool.name}"`
            : `In its present mode this agent may not use "${tool.name}"`,
        ),
      );
    }

    // Once a person was asked, their answer counts, even if the mode no longer asks.
    const request = previous && (await findApproval(tx, previous.id));
    if (request) return useApproval(tx, tool, input, hash, previous.id, request);
    if (tool.handoff && verdict === 'allow') {
      const terms = { ...options, run, role, mode, terms: tool.handoff };
      return handOver(tx, terms, tool, input, previous, forbid, () =>
        insert(tx, callKey, tool, input, hash),
      );
    }
    const id = previous?.id ?? (await insert(tx, callKey, tool, input, hash));
    if (verdict === 'allow') return start(tx, id, tool, input);
    await requestApproval(tx, id, tool, input, hash, callOptions);
    return refuse(new RunStopped('suspended'));
  }

  /** The run pauses while another agent works, and comes back here when that has ended. */
  async function handOver(
    tx: Transaction,
    asking: Omit<Parameters<typeof prepareHandoff>[1], 'maxTokens'>,
    tool: ToolDefinition,
    input: unknown,
    previous: ToolRow | undefined,
    forbid: (error: ToolError) => Promise<Admission>,
    insertCall: () => Promise<string>,
  ): Promise<Admission> {
    const child = previous && (await childOf(tx, previous.id));
    if (child) {
      if (!isFinished(child.status)) return refuse(new RunStopped('suspended'));
      const output = storable(tool.output.parse(resultOf(child, tool.maxOutputBytes)));
      await finish(tx, previous.id, tool, 'SUCCEEDED', { output });
      // What the other agent used is taken from this run's limit, not added to its own use.
      const { tokens } = await familyUsage(tx, child.id);
      await updateExecution(tx, ref, {
        from: ['RUNNING'],
        set: { maxTokens: limits.maxTokens - tokens },
        events: [],
      });
      return { kind: 'replay', output };
    }
    const [open] = await tx
      .select({ id: agentExecution.id })
      .from(agentExecution)
      .where(
        and(
          eq(agentExecution.parentExecutionId, ref.executionId),
          isNull(agentExecution.finishedAt),
        ),
      );
    // One at a time. This call gets its turn when the step runs again.
    if (open) return refuse(new RunStopped('suspended'));
    const given = tool.input.parse(input) as Parameters<typeof prepareHandoff>[2];
    const prepared = await prepareHandoff(tx, { ...asking, maxTokens: limits.maxTokens }, given);
    if (prepared instanceof ToolError) return forbid(prepared);
    const id = await insertCall();
    const { id: childExecutionId } = await startHandoff(tx, ref, id, prepared);
    await start(tx, id, tool, input, { childExecutionId });
    return refuse(new RunStopped('suspended'));
  }

  async function findApproval(tx: Transaction, toolExecutionId: string) {
    const [request] = await tx
      .select()
      .from(approval)
      .where(eq(approval.toolExecutionId, toolExecutionId))
      .for('update');
    return request;
  }

  async function requestApproval(
    tx: Transaction,
    id: string,
    tool: ToolDefinition,
    input: unknown,
    hash: string,
    { reason = '', impact = '' }: CallOptions,
  ): Promise<void> {
    const [request] = await tx
      .insert(approval)
      .values({
        workspaceId: ref.workspaceId,
        executionId: ref.executionId,
        toolExecutionId: id,
        tool: tool.name,
        requiredPermission: tool.permission,
        risk: tool.risk,
        target: tool.target(input),
        parameters: input,
        operationHash: hash,
        agentReason: storable(reason.slice(0, 2000)),
        expectedImpact: storable(impact.slice(0, 2000)),
        requestedBy: ref.userId,
        expiresAt: new Date(Date.now() + APPROVAL_LIFETIME_MS),
      })
      .returning();
    await record(tx, {
      type: 'approval.requested',
      payload: { approvalId: request!.id, tool: tool.name, target: request!.target },
    });
  }

  /** Handles a call made before this step was repeated. Undefined means it should go ahead. */
  async function settle(
    tx: Transaction,
    tool: ToolDefinition,
    row: ToolRow,
  ): Promise<Admission | undefined> {
    switch (row.status) {
      case 'SUCCEEDED':
        return { kind: 'replay', output: row.output };
      case 'FAILED':
      case 'DENIED':
        return refuse(new ToolError(row.error!.code, row.error!.message));
      case 'UNKNOWN':
        return refuse(outcomeUnknown(tool));
      case 'STARTED':
        // The worker died between starting the call and recording how it ended.
        if (tool.repeatable) return undefined;
        if (tool.findOutcome) return { kind: 'ask', id: row.id };
        await finish(tx, row.id, tool, 'UNKNOWN', { error: toFailure(outcomeUnknown(tool)) });
        return refuse(outcomeUnknown(tool));
      case 'PENDING_APPROVAL':
        return undefined;
    }
  }

  async function checkBudget(tx: Transaction, run: Execution, tool: ToolDefinition) {
    if (run.toolCallsUsed >= limits.maxToolCalls) {
      return new RunError(
        'TOOL_CALL_LIMIT',
        `Reached the limit of ${limits.maxToolCalls} tool calls`,
      );
    }
    const [recent] = await tx
      .select({ total: count() })
      .from(toolExecution)
      .where(
        and(
          eq(toolExecution.workspaceId, ref.workspaceId),
          eq(toolExecution.tool, tool.name),
          gt(toolExecution.startedAt, sql`now() - interval '1 minute'`),
        ),
      );
    if (recent!.total >= tool.maxPerMinute) {
      return new ToolError(
        'RATE_LIMITED',
        `"${tool.name}" was called too often in the last minute`,
      );
    }
    return undefined;
  }

  async function useApproval(
    tx: Transaction,
    tool: ToolDefinition,
    input: unknown,
    hash: string,
    id: string,
    request: typeof approval.$inferSelect,
  ): Promise<Admission> {
    const deny = async (code: string, message: string) => {
      const error = new ToolError(code, message);
      await finish(tx, id, tool, 'DENIED', { error: toFailure(error) });
      return refuse(error);
    };
    if (request.expiresAt <= new Date() && !request.consumedAt) {
      if (request.status === 'PENDING') {
        await tx.update(approval).set({ status: 'EXPIRED' }).where(eq(approval.id, request.id));
        await writeAudit(tx, {
          workspaceId: ref.workspaceId,
          actorUserId: ref.userId,
          action: 'approval.expired',
          target: ['approval', request.id],
          metadata: { tool: tool.name, target: request.target, hash },
          requestId: ref.executionId,
        });
      }
      return deny('APPROVAL_EXPIRED', 'The approval ran out of time');
    }
    if (request.status === 'PENDING') return refuse(new RunStopped('suspended'));
    if (request.status !== 'APPROVED') return deny('APPROVAL_REJECTED', 'A person rejected this');

    // A repeatable call that was interrupted keeps the approval it already used.
    if (!request.consumedAt) {
      const approver = await currentRole(tx, ref.workspaceId, request.decidedBy!);
      const stillValid =
        request.operationHash === hash &&
        approver &&
        roleHasPermission(approver, 'approval:decide') &&
        roleHasPermission(approver, tool.permission) &&
        // Asked again here: the workspace may have become stricter since.
        !(await approvalProblem(tx, {
          workspaceId: ref.workspaceId,
          approver: request.decidedBy!,
          requestedBy: request.requestedBy,
        }));
      if (!stillValid) return deny('APPROVAL_INVALID', 'The approval no longer covers this');
      await tx.update(approval).set({ consumedAt: new Date() }).where(eq(approval.id, request.id));
      await writeAudit(tx, {
        workspaceId: ref.workspaceId,
        actorUserId: ref.userId,
        action: 'tool.executed',
        target: ['approval', request.id],
        metadata: { tool: tool.name, target: request.target, hash, approvedBy: request.decidedBy },
        requestId: ref.executionId,
      });
    }
    return start(tx, id, tool, input);
  }

  async function insert(
    tx: Transaction,
    callKey: string,
    tool: ToolDefinition,
    input: unknown,
    hash: string,
  ): Promise<string> {
    const [row] = await tx
      .insert(toolExecution)
      .values({
        workspaceId: ref.workspaceId,
        executionId: ref.executionId,
        callKey,
        tool: tool.name,
        toolVersion: tool.version,
        target: tool.target(input),
        status: 'PENDING_APPROVAL',
        operationHash: hash,
        input,
      })
      .returning({ id: toolExecution.id });
    await updateExecution(tx, ref, {
      from: ['RUNNING'],
      set: { toolCallsUsed: sql`tool_calls_used + 1` },
      events: [],
    });
    return row!.id;
  }

  /** Commits before the tool runs, so a crash leaves proof that it may have. */
  async function start(
    tx: Transaction,
    id: string,
    tool: ToolDefinition,
    input: unknown,
    more: Record<string, unknown> = {},
  ): Promise<Admission> {
    await tx
      .update(toolExecution)
      .set({ status: 'STARTED', startedAt: new Date() })
      .where(eq(toolExecution.id, id));
    await record(tx, {
      type: 'tool.started',
      payload: { toolExecutionId: id, tool: tool.name, target: tool.target(input), ...more },
    });
    return { kind: 'execute', id };
  }

  function execute(tool: ToolDefinition, input: unknown, id: string): Promise<unknown> {
    const attributes = { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': tool.name };
    return tracer.startActiveSpan(`execute_tool ${tool.name}`, { attributes }, async (span) => {
      const began = performance.now();
      let outcome = 'ok';
      try {
        return await attempt(tool, input, id);
      } catch (error) {
        outcome = error instanceof ToolError || error instanceof RunError ? error.code : 'stopped';
        span.setStatus({ code: SpanStatusCode.ERROR, message: outcome });
        throw error;
      } finally {
        callTime.record(performance.now() - began, { tool: tool.name, outcome });
        span.end();
      }
    });
  }

  async function attempt(tool: ToolDefinition, input: unknown, id: string): Promise<unknown> {
    const timeout = AbortSignal.timeout(tool.timeoutMs);
    const signal = AbortSignal.any([options.signal, timeout]);
    let output: unknown;
    try {
      // Raced, because a tool may ignore its signal.
      const result = await untilAborted(tool.execute(input, contextOf(id, signal)), signal);
      output = accept(tool, result);
    } catch (cause) {
      const stopped: unknown = options.signal.reason;
      // The call did not fail, this worker lost the run. Left as started, the next worker repeats it if
      // that is safe. A recorded failure would be replayed instead.
      if (stopped instanceof RunStopped && stopped.reason === 'lease_lost') throw stopped;
      return conclude(tool, input, id, classify(tool, cause, timeout.aborted));
    }
    await transaction((tx) => finish(tx, id, tool, 'SUCCEEDED', { output }));
    return output;
  }

  /** Records how a call ended that did not answer properly. What the outside system knows comes first. */
  async function conclude(
    tool: ToolDefinition,
    input: unknown,
    id: string,
    error: ToolError | RunError,
  ): Promise<unknown> {
    let ended = error;
    let found: { output: unknown } | undefined;
    if (tool.findOutcome) {
      // Of its own: the call may have failed because its time was up or the run was cancelled.
      const signal = AbortSignal.timeout(tool.timeoutMs);
      try {
        found = await untilAborted(tool.findOutcome(input, contextOf(id, signal)), signal);
        if (found) found = { output: accept(tool, found.output) };
      } catch (cause) {
        // Nobody could confirm that nothing happened.
        found = undefined;
        const unknown = outcomeUnknown(tool);
        ended = new RunError(unknown.code, unknown.message, { cause });
      }
    }
    if (found) {
      const { output } = found;
      await transaction((tx) => finish(tx, id, tool, 'SUCCEEDED', { output }));
      return output;
    }
    const status = ended instanceof RunError ? 'UNKNOWN' : 'FAILED';
    await transaction((tx) => finish(tx, id, tool, status, { error: toFailure(ended) }));
    throw ended;
  }

  const contextOf = (id: string, signal: AbortSignal) => ({
    workspaceId: ref.workspaceId,
    userId: ref.userId,
    idempotencyKey: id,
    signal,
  });

  async function finish(
    tx: Transaction,
    id: string,
    tool: ToolDefinition,
    status: 'SUCCEEDED' | 'FAILED' | 'DENIED' | 'UNKNOWN',
    result: { output?: unknown; error?: { code: string; message: string } },
  ): Promise<void> {
    await tx
      .update(toolExecution)
      .set({ status, ...result, finishedAt: new Date() })
      .where(eq(toolExecution.id, id));
    const type = (
      {
        SUCCEEDED: 'tool.succeeded',
        FAILED: 'tool.failed',
        DENIED: 'tool.denied',
        UNKNOWN: 'tool.outcome_unknown',
      } as const
    )[status];
    await record(tx, {
      type,
      payload: {
        toolExecutionId: id,
        tool: tool.name,
        ...(result.error && { error: result.error }),
      },
    });
  }

  /** `finished` is the call the refusal ended, whose event is written already. */
  async function recordRefusal(
    tx: Transaction,
    tool: string,
    error: ToolError | RunError,
    finished?: ToolRow,
  ): Promise<void> {
    refusals.add(1, { code: error.code });
    if (!finished) {
      await record(tx, { type: 'tool.denied', payload: { tool, error: toFailure(error) } });
    }
    if (!OVERREACH.includes(error.code)) return;
    await writeAudit(tx, {
      workspaceId: ref.workspaceId,
      actorUserId: ref.userId,
      action: 'tool.refused',
      target: ['execution', ref.executionId],
      metadata: { agent: agent.id, tool, code: error.code },
      requestId: ref.executionId,
    });
  }

  async function record(tx: Transaction, event: NewEvent): Promise<void> {
    const row = await updateExecution(tx, ref, {
      from: ['RUNNING'],
      lease: options.lease,
      events: [event],
    });
    if (!row) throw new RunStopped('lease_lost');
  }

  return call;
}

/** The output as it is stored. Throws no ToolError, because the tool did run. */
function accept(tool: ToolDefinition, result: unknown): unknown {
  const output = storable(tool.output.parse(result));
  if (Buffer.byteLength(JSON.stringify(output)) > tool.maxOutputBytes) {
    throw new Error(`"${tool.name}" returned too much`);
  }
  return output;
}

const outcomeUnknown = (tool: ToolDefinition) =>
  new RunError(
    'TOOL_OUTCOME_UNKNOWN',
    `"${tool.name}" was interrupted. It may or may not have taken effect: check before trying again`,
  );

function classify(tool: ToolDefinition, cause: unknown, timedOut: boolean): ToolError | RunError {
  if (cause instanceof ToolError) return cause;
  if (!tool.repeatable) {
    const unknown = outcomeUnknown(tool);
    return new RunError(unknown.code, unknown.message, { cause });
  }
  return timedOut
    ? new ToolError('TOOL_TIMEOUT', `"${tool.name}" took longer than ${tool.timeoutMs} ms`, {
        cause,
      })
    : new ToolError('TOOL_FAILED', `"${tool.name}" failed`, { cause });
}

const describe = (error: z.ZodError) =>
  error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ');

export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason as Error);
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
