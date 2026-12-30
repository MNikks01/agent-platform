import { metrics, SpanStatusCode, trace, type Span } from '@opentelemetry/api';
import type { ExecutionStatus } from '@platform/contracts';
import {
  queueEmail,
  schema,
  withContext,
  type Database,
  type Transaction,
} from '@platform/database';
import { and, count, eq, gt, gte, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Agent, AgentRegistry, Limits, StepResult } from './agent.ts';
import { InfrastructureError, RunError, RunStopped, toFailure, ToolError } from './errors.ts';
import { storable } from './json.ts';
import type { LanguageModel, ModelRequest, ModelResponse } from './model.ts';
import { isFinished } from './lifecycle.ts';
import { findSettings, tighten } from './settings.ts';
import {
  lockExecution,
  familyUsage,
  updateExecution,
  type Execution,
  type ExecutionRef,
  type NewEvent,
} from './store.ts';
import { createToolCaller, untilAborted } from './tool-caller.ts';

const { agentExecution, approval, usageRecord, user, workspace, workspaceMember } = schema;

/** Owners get a mail when this share of the monthly budget is used. */
/** The code of a model call that ended without a word from the provider. */
const NO_ANSWER = 'MODEL_NO_ANSWER';
const WARN_AT = 0.8;

const tracer = trace.getTracer('agent-runtime');
const meter = metrics.getMeter('agent-runtime');
const duration = meter.createHistogram('agent.execution.active_time', { unit: 'ms' });
const tokens = meter.createCounter('agent.model.tokens');
const missedNotices = meter.createCounter('agent.notification.failed');
const leasesLost = meter.createCounter('agent.lease.lost');
const recoveries = meter.createCounter('agent.recovery.runs');
const modelTime = meter.createHistogram('agent.model.duration', { unit: 'ms' });

export interface Notifier {
  /**
   * Asks a worker to pick the run up. Best effort: the sweeper finds runs this misses. Neither method may
   * keep its caller waiting for more than a second or so.
   */
  enqueue(run: Execution): Promise<void>;
  /** Tells open event streams to look again. Best effort: they also look on a timer. */
  changed(executionId: string): Promise<void>;
}

export interface RuntimeLogger {
  info(fields: object, message: string): void;
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface RuntimeDependencies {
  db: Database;
  agents: AgentRegistry;
  model: LanguageModel;
  notifier: Notifier;
  log: RuntimeLogger;
  leaseMs: number;
  heartbeatMs: number;
  /** Which build this is. Recorded with each run, since it fixes prompts, tools and workflows. */
  release: string;
}

const MAX_CRASHES = 5;

/** Notifications must never fail a run whose state is already saved. */
async function notify(deps: RuntimeDependencies, work: Promise<void>): Promise<void> {
  await work.catch((err: unknown) => {
    missedNotices.add(1);
    deps.log.warn({ err }, 'notification failed');
  });
}

/** Takes a queued run and works on it until it finishes, pauses or is taken away. */
export async function runExecution(
  deps: RuntimeDependencies,
  ref: ExecutionRef,
  shutdown: AbortSignal,
): Promise<void> {
  const lease = randomUUID();
  const claimed = await withContext(deps.db, ref, (tx) =>
    updateExecution(tx, ref, {
      from: ['QUEUED'],
      to: 'RUNNING',
      set: {
        leaseOwner: lease,
        leaseExpiresAt: leaseUntil(deps),
        startedAt: sql`coalesce(started_at, now())`,
      },
      events: [{ type: 'execution.started', payload: { release: deps.release } }],
    }),
  );
  // Delivered twice, cancelled meanwhile, or already taken: all normal.
  if (!claimed) return;
  // Not waited for: the lease is running already, and only the heartbeat below keeps it.
  void notify(deps, deps.notifier.changed(ref.executionId));
  await tracer.startActiveSpan(
    `agent ${claimed.agentId}`,
    {
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.id': claimed.agentId,
        'gen_ai.agent.version': claimed.agentVersion,
        'platform.execution.id': ref.executionId,
        'platform.workspace.id': ref.workspaceId,
      },
    },
    async (span) => {
      try {
        await new Run(deps, ref, lease, claimed, shutdown, span).work();
      } finally {
        span.end();
      }
    },
  );
}

const leaseUntil = (deps: RuntimeDependencies) =>
  sql`now() + ${deps.leaseMs} * interval '1 millisecond'`;

class Run {
  private readonly deps: RuntimeDependencies;
  private readonly ref: ExecutionRef;
  private readonly lease: string;
  private readonly shutdown: AbortSignal;
  private readonly span: Span;
  private execution: Execution;
  private readonly controller = new AbortController();
  /** The agent's own limits, made tighter by the settings this run started under. */
  private limits!: Limits;
  private maxCostUsd: number | null = null;
  /** Active time is counted from here and saved with each step. */
  private countedUntil = performance.now();

  constructor(
    deps: RuntimeDependencies,
    ref: ExecutionRef,
    lease: string,
    execution: Execution,
    shutdown: AbortSignal,
    span: Span,
  ) {
    this.deps = deps;
    this.ref = ref;
    this.lease = lease;
    this.execution = execution;
    this.shutdown = shutdown;
    this.span = span;
  }

  async work(): Promise<void> {
    const { deps, ref } = this;
    const stop = (reason: RunStopped) => this.controller.abort(reason);
    let timer: NodeJS.Timeout | undefined;
    const heartbeat = this.startHeartbeat(stop);
    try {
      const agent = deps.agents.get(this.execution.agentId);
      if (agent?.version !== this.execution.agentVersion) {
        throw new RunError(
          'AGENT_VERSION_CHANGED',
          'The agent was updated while this run was in progress. Start it again',
        );
      }
      const { settingsVersion, workspaceId, maxCostUsd } = this.execution;
      const settings = await this.transaction((tx) =>
        findSettings(tx, workspaceId, agent.id, settingsVersion),
      );
      this.limits = tighten(agent.limits, settings);
      const costs = [settings?.maxCostUsd, maxCostUsd].filter((usd) => typeof usd === 'number');
      this.maxCostUsd = costs.length ? Math.min(...costs) : null;
      timer = setTimeout(
        () => stop(new RunStopped('timed_out')),
        Math.max(0, this.limits.maxActiveMs - this.execution.activeMs),
      );
      let output: { done: unknown } | undefined;
      while (!output) {
        // A step in progress may finish during shutdown; the next one belongs to another worker.
        if (this.shutdown.aborted) throw new RunStopped('shutdown');
        output = await this.step(agent);
      }
      await this.finish(
        'COMPLETED',
        { output: output.done, stepsUsed: sql`steps_used + 1` },
        { type: 'execution.completed' },
      );
    } catch (error) {
      await this.stop(error);
    } finally {
      clearTimeout(timer);
      clearInterval(heartbeat);
      await notify(deps, deps.notifier.changed(ref.executionId));
    }
  }

  /** Keeps the lease, and learns from the same query whether someone asked to cancel. */
  private startHeartbeat(stop: (reason: RunStopped) => void) {
    const { deps } = this;
    let lastSuccess = performance.now();
    const beat = async () => {
      const rows = await withContext(deps.db, this.ref, (tx) =>
        tx
          .update(agentExecution)
          .set({ leaseExpiresAt: leaseUntil(deps) })
          .where(
            and(
              eq(agentExecution.id, this.ref.executionId),
              eq(agentExecution.leaseOwner, this.lease),
            ),
          )
          .returning({ cancel: agentExecution.cancelRequestedAt }),
      );
      lastSuccess = performance.now();
      if (!rows[0]) stop(new RunStopped('lease_lost'));
      else if (rows[0].cancel) stop(new RunStopped('cancelled'));
    };
    return setInterval(() => {
      // Another worker may own the run by now, so this one must stop acting.
      if (performance.now() - lastSuccess > deps.leaseMs) stop(new RunStopped('lease_lost'));
      beat().catch((err: unknown) => {
        deps.log.warn({ err, executionId: this.ref.executionId }, 'heartbeat failed');
      });
    }, deps.heartbeatMs);
  }

  private async step(agent: Agent): Promise<{ done: unknown } | undefined> {
    const { stepsUsed, currentStep, maxTokens } = this.execution;
    // Lower for a run that another one asked for, and after other agents used some of it.
    const limits = {
      ...this.limits,
      maxTokens: Math.min(this.limits.maxTokens, maxTokens ?? Infinity),
    };
    if (stepsUsed >= limits.maxSteps) {
      throw new RunError('STEP_LIMIT', `Reached the limit of ${limits.maxSteps} steps`);
    }
    /** The first reason to stop. A step that catches the error still cannot go on. */
    let stopped: unknown;
    const guard = async <T>(work: Promise<T>): Promise<T> => {
      try {
        return await work;
      } catch (error) {
        if (!(error instanceof ToolError)) stopped ??= error;
        throw error;
      }
    };
    const goOn = () => {
      if (stopped) throw stopped as Error;
    };
    const { signal } = this.controller;
    const callTool = createToolCaller({
      ref: this.ref,
      lease: this.lease,
      agent,
      agents: this.deps.agents,
      limits,
      maxCostUsd: this.maxCostUsd,
      stepNumber: stepsUsed,
      signal,
      goOn,
      transaction: (work) => this.transaction(work),
    });
    let usedModel = false;
    let over = false;
    const pending: Promise<unknown>[] = [];
    /** A step may forget to wait for a call. It is still waited for, and its failure still counts. */
    const track = <T>(start: () => Promise<T>): Promise<T> => {
      const work = guard(over ? Promise.reject(new Error('The step has ended')) : start());
      pending.push(work.catch(() => undefined));
      return work;
    };
    const call = (name: string, input: unknown, options?: object) => {
      const misuse = new Error('A step called a tool after a model. Do that in the next step');
      return track(() =>
        usedModel
          ? Promise.reject(misuse)
          : callTool(name, input, options).finally(() => this.changed()),
      );
    };
    const result = await tracer.startActiveSpan(`step ${currentStep}`, async (span) => {
      try {
        const work = agent.run(currentStep, {
          state: this.execution.state,
          signal,
          call: (tool, input, options) => call(tool.name, input, options) as Promise<never>,
          callByName: call,
          generate: (request) => {
            usedModel = true;
            return track(async () => {
              goOn();
              return this.generate(request, limits.maxTokens, limits.maxModelRetries);
            });
          },
        });
        return await untilAborted(work, signal);
      } catch (error) {
        throw stopped ?? error;
      } finally {
        over = true;
        await Promise.all(pending);
        span.end();
      }
    });
    if (stopped) throw stopped as Error;
    if ('done' in result) {
      const done = storable(result.done);
      checkSize(done, limits.maxStateBytes);
      return { done };
    }
    await this.saveStep(result, limits.maxStateBytes);
    return undefined;
  }

  private async saveStep(
    result: Exclude<StepResult<unknown>, { done: unknown }>,
    maxStateBytes: number,
  ): Promise<void> {
    const state = storable(result.state);
    checkSize(state, maxStateBytes);
    const activeMs = this.takeActiveMs();
    const saved = await this.transaction((tx) =>
      updateExecution(tx, this.ref, {
        from: ['RUNNING'],
        lease: this.lease,
        set: {
          state,
          currentStep: result.next,
          stepsUsed: sql`steps_used + 1`,
          activeMs: sql`active_ms + ${activeMs}`,
          crashCount: 0,
        },
        events: [
          {
            type: 'step.completed',
            payload: { step: this.execution.currentStep, next: result.next },
          },
        ],
      }),
    );
    if (!saved) throw new RunStopped('lease_lost');
    this.execution = saved;
    this.changed();
  }

  /**
   * Checks the limits in dollars, and writes down the most this call can cost. Runs working at once see
   * each other's calls in progress, and a call whose answer is lost still counts.
   */
  private async reserve(request: ModelRequest, maxOutputTokens: number): Promise<string> {
    const { ref, maxCostUsd } = this;
    const { workspaceId, executionId } = ref;
    // A token has three characters or more in most text.
    const written = request.system.length + JSON.stringify(request.messages).length;
    const inputTokens = Math.ceil(written / 3);
    const { id, budget, spent } = await this.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`budget ${workspaceId}`}, 0))`,
      );
      const [settings] = await tx
        .select({ budget: workspace.monthlyBudgetUsd })
        .from(workspace)
        .where(eq(workspace.id, workspaceId));
      const [month] = await tx
        .select({ spent: sql<string>`coalesce(sum(${usageRecord.costMicroUsd}), 0)` })
        .from(usageRecord)
        .where(
          and(
            eq(usageRecord.workspaceId, workspaceId),
            gte(usageRecord.createdAt, sql`date_trunc('month', now(), 'UTC')`),
          ),
        );
      const budget = settings!.budget;
      const spent = Number(month!.spent) / 1_000_000;
      if (spent >= budget) {
        throw new RunError(
          'BUDGET_REACHED',
          `This workspace has used its model budget of $${budget} for this month`,
        );
      }
      if (maxCostUsd !== null && (await familyUsage(tx, executionId)).usd >= maxCostUsd) {
        throw new RunError('COST_LIMIT', `This run reached its limit of $${maxCostUsd}`);
      }
      const [row] = await tx
        .insert(usageRecord)
        .values({
          workspaceId,
          executionId,
          model: request.model,
          inputTokens,
          outputTokens: maxOutputTokens,
          costMicroUsd:
            this.deps.model.estimate?.(request.model, inputTokens, maxOutputTokens) ?? null,
          isEstimate: true,
        })
        .returning({ id: usageRecord.id });
      return { id: row!.id, budget, spent };
    });
    if (spent >= budget * WARN_AT) await this.warnOwners(spent, budget);
    return id;
  }

  /** Once a month, however many runs notice at the same time. */
  private async warnOwners(spent: number, budget: number): Promise<void> {
    const { workspaceId } = this.ref;
    await this.transaction(async (tx) => {
      const month = sql`to_char(now() at time zone 'UTC', 'YYYY-MM')`;
      const [warned] = await tx
        .update(workspace)
        .set({ budgetWarnedFor: month })
        .where(
          and(
            eq(workspace.id, workspaceId),
            sql`${workspace.budgetWarnedFor} is distinct from ${month}`,
          ),
        )
        .returning({ name: workspace.name });
      if (!warned) return;
      const owners = await tx
        .select({ email: user.email })
        .from(workspaceMember)
        .innerJoin(user, eq(user.id, workspaceMember.userId))
        .where(
          and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.role, 'OWNER')),
        );
      for (const { email } of owners) {
        await queueEmail(tx, {
          to: email,
          subject: 'Most of the model budget is used',
          text: `The workspace "${warned.name}" has used about $${spent.toFixed(2)} of its $${budget} model budget for this month. Runs that need a model stop when it is used up. An owner or admin can change it under Settings.`,
        });
      }
    });
  }

  private async generate(
    request: ModelRequest,
    maxTokens: number,
    maxRetries: number,
  ): Promise<ModelResponse> {
    const { ref, controller } = this;
    const remaining = maxTokens - this.execution.tokensUsed;
    if (remaining <= 0)
      throw new RunError('TOKEN_LIMIT', `Reached the limit of ${maxTokens} tokens`);
    const maxOutputTokens = Math.min(request.maxOutputTokens ?? 8_192, remaining);
    const callId = await this.reserve(request, maxOutputTokens);
    return tracer.startActiveSpan(
      `chat ${request.model}`,
      { attributes: { 'gen_ai.operation.name': 'chat', 'gen_ai.request.model': request.model } },
      async (span) => {
        try {
          const { signal } = controller;
          const startedAt = performance.now();
          const took = () => Math.round(performance.now() - startedAt);
          const answer = this.deps.model.generate(
            { ...request, maxOutputTokens },
            { signal, maxRetries },
          );
          const response = await untilAborted(answer, signal).catch(async (cause: unknown) => {
            // Stopped from here, which says nothing about the provider. The estimate stays.
            if (signal.aborted) throw cause;
            const error =
              cause instanceof RunError
                ? cause
                : new RunError(NO_ANSWER, 'The model provider did not answer', { cause });
            await this.recordFailedCall(callId, request.model, error.code, took());
            throw error;
          });
          const durationMs = took();
          modelTime.record(durationMs, { 'gen_ai.request.model': request.model });
          const { inputTokens, outputTokens, costMicroUsd } = response;
          span.setAttributes({
            'gen_ai.usage.input_tokens': inputTokens,
            'gen_ai.usage.output_tokens': outputTokens,
            'gen_ai.response.finish_reasons': [response.finishReason],
          });
          const labels = { 'gen_ai.request.model': request.model };
          tokens.add(inputTokens, { ...labels, 'gen_ai.token.type': 'input' });
          tokens.add(outputTokens, { ...labels, 'gen_ai.token.type': 'output' });
          const saved = await this.transaction(async (tx) => {
            await tx
              .update(usageRecord)
              .set({ inputTokens, outputTokens, costMicroUsd, durationMs, isEstimate: false })
              .where(eq(usageRecord.id, callId));
            return updateExecution(tx, ref, {
              from: ['RUNNING'],
              lease: this.lease,
              set: { tokensUsed: sql`tokens_used + ${inputTokens + outputTokens}` },
              events: [
                {
                  type: 'model.responded',
                  payload: { model: request.model, inputTokens, outputTokens },
                },
              ],
            });
          });
          if (!saved) throw new RunStopped('lease_lost');
          this.execution = { ...this.execution, tokensUsed: saved.tokensUsed };
          this.changed();
          return response;
        } finally {
          span.end();
        }
      },
    );
  }

  private async recordFailedCall(id: string, model: string, error: string, durationMs: number) {
    modelTime.record(durationMs, { 'gen_ai.request.model': model, 'error.type': error });
    // A provider that said no charges nothing. One that fell silent may have worked, so the estimate stays.
    const free = { inputTokens: 0, outputTokens: 0, costMicroUsd: 0, isEstimate: false };
    await this.transaction((tx) =>
      tx
        .update(usageRecord)
        .set({ durationMs, error, ...(error !== NO_ANSWER && free) })
        .where(eq(usageRecord.id, id)),
    );
  }

  /** Turns whatever ended the loop into a saved state. */
  private async stop(error: unknown): Promise<void> {
    const { deps, ref } = this;
    const executionId = ref.executionId;
    try {
      if (error instanceof RunStopped) {
        switch (error.reason) {
          case 'lease_lost': {
            leasesLost.add(1);
            deps.log.warn({ executionId }, 'lease lost, leaving the run to its new owner');
            return;
          }
          case 'cancelled': {
            await this.finish('CANCELLED', {}, { type: 'execution.cancelled' });
            return;
          }
          case 'timed_out': {
            await this.finish(
              'TIMED_OUT',
              {
                error: { code: 'TIME_LIMIT', message: 'The run reached its time limit' },
              },
              { type: 'execution.timed_out' },
            );
            return;
          }
          case 'suspended': {
            await this.suspend();
            return;
          }
          case 'shutdown': {
            await this.release();
            return;
          }
        }
      }
      if (error instanceof InfrastructureError) {
        // Nothing more can be saved with certainty. Recovery picks the run up once the lease runs
        // out, which also gives the database time to come back.
        deps.log.error({ err: error, executionId }, 'infrastructure failed, leaving the run');
        return;
      }
      const known = error instanceof RunError || error instanceof ToolError;
      deps.log[known ? 'info' : 'error']({ err: error, executionId }, 'run failed');
      const failure = known
        ? toFailure(error)
        : { code: 'INTERNAL', message: 'The agent failed unexpectedly' };
      this.span.setStatus({ code: SpanStatusCode.ERROR, message: failure.code });
      await this.finish(
        'FAILED',
        { error: failure },
        {
          type: 'execution.failed',
          payload: { error: failure },
        },
      );
    } catch (err) {
      // The state could not be saved. The lease runs out and the sweeper takes over.
      deps.log.error({ err, executionId }, 'could not save how the run ended');
    }
  }

  private async finish(
    to: ExecutionStatus,
    set: Partial<Record<keyof Execution, unknown>>,
    event: NewEvent,
  ): Promise<void> {
    const activeMs = this.takeActiveMs();
    const row = await this.transaction((tx) =>
      updateExecution(tx, this.ref, {
        from: ['RUNNING'],
        to,
        lease: this.lease,
        set: { ...set, activeMs: sql`active_ms + ${activeMs}` },
        events: [event],
      }),
    );
    if (!row) return;
    this.span.setAttribute('platform.execution.status', to);
    duration.record(row.activeMs, { agent: row.agentId, status: to });
    await enqueueParent(this.deps, this.ref, row);
  }

  /**
   * Pauses for a person or for another agent. If they finished between the request and now, nobody
   * would wake the run again, so it goes straight back to the queue. The row lock makes the two cases
   * exclusive. It also shows a wish to cancel that came too late for the last heartbeat.
   */
  private async suspend(): Promise<void> {
    const activeMs = this.takeActiveMs();
    const { row, child } = await this.transaction(async (tx) => {
      const run = await lockExecution(tx, this.ref.executionId);
      const set = { activeMs: sql`active_ms + ${activeMs}` };
      const from: ExecutionStatus[] = ['RUNNING'];
      if (run?.cancelRequestedAt) {
        const events: NewEvent[] = [{ type: 'execution.cancelled' }];
        const change = { from, to: 'CANCELLED' as const, lease: this.lease, set, events };
        return { row: await updateExecution(tx, this.ref, change), child: undefined };
      }
      const [open] = await tx
        .select({ total: count() })
        .from(approval)
        .where(
          and(
            eq(approval.executionId, this.ref.executionId),
            eq(approval.status, 'PENDING'),
            gt(approval.expiresAt, sql`now()`),
          ),
        );
      const [child] = await tx
        .select()
        .from(agentExecution)
        .where(
          and(
            eq(agentExecution.parentExecutionId, this.ref.executionId),
            isNull(agentExecution.finishedAt),
          ),
        );
      const to = open!.total ? 'WAITING_FOR_APPROVAL' : child ? 'WAITING_FOR_AGENT' : 'QUEUED';
      const row = await updateExecution(tx, this.ref, {
        from,
        to,
        lease: this.lease,
        set,
        events: [{ type: to === 'QUEUED' ? 'execution.queued' : 'execution.waiting' }],
      });
      return { row, child };
    });
    if (row?.status === 'QUEUED') await this.requeue(row);
    if (row?.status === 'CANCELLED') await enqueueParent(this.deps, this.ref, row);
    if (child?.status === 'QUEUED') {
      await notify(this.deps, this.deps.notifier.enqueue(child));
    }
  }

  private async release(): Promise<void> {
    const activeMs = this.takeActiveMs();
    const row = await this.transaction((tx) =>
      updateExecution(tx, this.ref, {
        from: ['RUNNING'],
        to: 'QUEUED',
        lease: this.lease,
        set: { activeMs: sql`active_ms + ${activeMs}` },
        events: [{ type: 'execution.queued' }],
      }),
    );
    if (row) await this.requeue(row);
  }

  private requeue(row: Execution) {
    return notify(this.deps, this.deps.notifier.enqueue(row));
  }

  private changed(): void {
    void notify(this.deps, this.deps.notifier.changed(this.ref.executionId));
  }

  private takeActiveMs(): number {
    const now = performance.now();
    const elapsed = Math.round(now - this.countedUntil);
    this.countedUntil = now;
    return elapsed;
  }

  private async transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withContext(this.deps.db, this.ref, work);
    } catch (cause) {
      // Reasons to end the run, found inside. They undo the transaction, and are no trouble of the database.
      if (cause instanceof RunStopped || cause instanceof RunError) throw cause;
      throw new InfrastructureError('Database call failed', { cause });
    }
  }
}

/** The run that waited for this one is queued already. This only makes a worker look at once. */
async function enqueueParent(
  deps: RuntimeDependencies,
  ref: ExecutionRef,
  { parentExecutionId }: Execution,
): Promise<void> {
  if (!parentExecutionId) return;
  const wake = async () => {
    const parent = { ...ref, executionId: parentExecutionId };
    const [row] = await withContext(deps.db, parent, (tx) =>
      tx.select().from(agentExecution).where(eq(agentExecution.id, parentExecutionId)),
    );
    if (row?.status === 'QUEUED') await deps.notifier.enqueue(row);
    await deps.notifier.changed(parentExecutionId);
  };
  await notify(deps, wake());
}

function checkSize(value: unknown, maxBytes: number): void {
  if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) {
    throw new RunError('STATE_LIMIT', `The run produced more than ${maxBytes} bytes of state`);
  }
}

export type FailedRecoveries = Map<string, { failures: number; until: number }>;
const RECOVERY_PAUSE_MS = 5_000;
const MAX_RECOVERY_PAUSE_MS = 5 * 60_000;

/**
 * Finds runs whose worker died, whose job was lost or whose approval expired, and requeues them. Ends
 * runs made for another one that has finished, or that took too long for it. A run that could not be
 * recovered is tried again after a pause that grows. `failing` remembers it from one round to the next.
 */
export async function recoverExecutions(
  deps: RuntimeDependencies,
  queuedGraceMs: number,
  failing: FailedRecoveries = new Map(),
): Promise<number> {
  const now = Date.now();
  // They come first again each time, so they must not take the places of the others.
  const resting = [...failing.values()].filter(({ until }) => until > now).length;
  const due = await deps.db.execute<{
    execution_id: string;
    workspace_id: string;
    user_id: string;
  }>(
    sql`select * from due_executions(${queuedGraceMs} * interval '1 millisecond', ${100 + resting})`,
  );
  const isDue = new Set(due.rows.map((row) => row.execution_id));
  for (const id of failing.keys()) if (!isDue.has(id)) failing.delete(id);
  for (const row of due.rows) {
    const before = failing.get(row.execution_id);
    if (before && before.until > now) continue;
    const ref = {
      executionId: row.execution_id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
    };
    try {
      const recovered = await withContext(deps.db, ref, (tx) => recover(tx, ref));
      if (recovered?.status === 'QUEUED') {
        await notify(deps, deps.notifier.enqueue(recovered));
      }
      if (recovered && isFinished(recovered.status)) await enqueueParent(deps, ref, recovered);
      await notify(deps, deps.notifier.changed(ref.executionId));
      failing.delete(ref.executionId);
      recoveries.add(1, { outcome: recovered ? 'recovered' : 'not_needed' });
    } catch (err) {
      const failures = (before?.failures ?? 0) + 1;
      const pauseMs = Math.min(RECOVERY_PAUSE_MS * 2 ** (failures - 1), MAX_RECOVERY_PAUSE_MS);
      failing.set(ref.executionId, { failures, until: now + pauseMs });
      recoveries.add(1, { outcome: 'failed' });
      const { executionId } = ref;
      deps.log.error({ err, executionId, failures, pauseMs }, 'could not recover a run');
    }
  }
  return due.rows.length;
}

/** Nobody waits for the result any more. Read without a lock: a run that ends locks the other way. */
async function isUnwanted(tx: Transaction, run: Execution): Promise<boolean> {
  if (!run.parentExecutionId) return false;
  if (run.handoffDeadline && run.handoffDeadline < new Date()) return true;
  const [parent] = await tx
    .select({ status: agentExecution.status })
    .from(agentExecution)
    .where(eq(agentExecution.id, run.parentExecutionId));
  return !parent || isFinished(parent.status);
}

async function recover(tx: Transaction, ref: ExecutionRef): Promise<Execution | undefined> {
  // Read again under a lock: the run may have moved since it was found.
  const [run] = await tx
    .select()
    .from(agentExecution)
    .where(eq(agentExecution.id, ref.executionId))
    .for('update');
  if (!run || isFinished(run.status)) return undefined;
  if (!run.cancelRequestedAt && (await isUnwanted(tx, run))) {
    const running = run.status === 'RUNNING';
    return updateExecution(tx, ref, {
      from: [run.status],
      ...(!running && { to: 'CANCELLED' }),
      set: { cancelRequestedAt: new Date() },
      events: [{ type: running ? 'execution.cancel_requested' : 'execution.cancelled' }],
    });
  }
  if (run.status === 'QUEUED') return run;
  if (run.status === 'WAITING_FOR_APPROVAL') {
    // The step runs again, finds the approval expired and records that.
    return updateExecution(tx, ref, {
      from: ['WAITING_FOR_APPROVAL'],
      to: 'QUEUED',
      events: [{ type: 'execution.queued' }],
    });
  }
  if (run.status !== 'RUNNING' || !run.leaseExpiresAt || run.leaseExpiresAt > new Date()) {
    return undefined;
  }
  if (run.cancelRequestedAt) {
    return updateExecution(tx, ref, {
      from: ['RUNNING'],
      to: 'CANCELLED',
      events: [{ type: 'execution.cancelled' }],
    });
  }
  const crashCount = run.crashCount + 1;
  if (crashCount >= MAX_CRASHES) {
    const error = {
      code: 'WORKER_LOST',
      message: `One step was interrupted ${crashCount} times`,
    };
    return updateExecution(tx, ref, {
      from: ['RUNNING'],
      to: 'FAILED',
      set: { error, crashCount },
      events: [{ type: 'execution.failed', payload: { error } }],
    });
  }
  return updateExecution(tx, ref, {
    from: ['RUNNING'],
    to: 'QUEUED',
    set: { crashCount },
    events: [{ type: 'execution.recovered' }],
  });
}
