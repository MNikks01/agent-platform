import { roleHasPermission, type Mode, type Role } from '@platform/contracts';
import { schema, type Transaction } from '@platform/database';
import { count, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Agent, AgentRegistry } from './agent.ts';
import { ToolError } from './errors.ts';
import { canonicalJson, sha256, storable } from './json.ts';
import { findSettings } from './settings.ts';
import { insertExecution } from './start.ts';
import { familyUsage, type Execution, type ExecutionRef } from './store.ts';
import type { HandoffTerms, ToolDefinition } from './tool.ts';

/**
 * How one agent asks another for help. It is an ordinary tool call, so the tool list, the role, the
 * mode, the budget and the record apply. The answer is data: nothing in it is carried out.
 */

const { agentExecution } = schema;

/** The run a person started is at depth 0. */
const MAX_DEPTH = 2;
const MAX_PER_RUN = 3;

const handoffInput = z.object({
  task: z.string().min(1).max(500),
  reason: z.string().min(1).max(1_000),
  /** Ids of what the asking agent found and bases this on. Without any there is no reason to ask. */
  evidence: z.array(z.string().max(200)).min(1).max(20),
  /** Checked against the input schema of the agent asked. */
  input: z.record(z.string(), z.unknown()),
});
const handoffResult = z.object({
  executionId: z.uuid(),
  agentId: z.string(),
  status: z.enum(['completed', 'failed', 'cancelled', 'timed_out']),
  report: z.unknown(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type HandoffResult = z.output<typeof handoffResult>;

export const defineHandoff = (
  terms: HandoffTerms & { description: string },
): ToolDefinition<typeof handoffInput, typeof handoffResult> => {
  const { description, ...handoff } = terms;
  return {
    name: `handoff.${handoff.to}`,
    description,
    version: '1',
    permission: 'execution:run',
    // The other agent's own calls are judged one by one when it makes them.
    risk: 'low',
    effect: 'reads',
    repeatable: true,
    maxPerMinute: 20,
    timeoutMs: handoff.maxMinutes * 60_000,
    maxOutputBytes: 500_000,
    input: handoffInput,
    output: handoffResult,
    handoff,
    target: () => handoff.to,
    execute: () => Promise.reject(new Error('The runtime carries out handoffs itself')),
  };
};

/** Everything that decides whether the run may ask, and what the new run may use. */
export async function prepareHandoff(
  tx: Transaction,
  asking: {
    run: Execution;
    agents: AgentRegistry;
    terms: HandoffTerms;
    role: Role;
    mode: Mode;
    maxTokens: number;
    maxCostUsd: number | null;
  },
  given: z.output<typeof handoffInput>,
) {
  const { run, agents, terms, role } = asking;
  const agent = agents.get(terms.to);
  if (!agent) return new ToolError('AGENT_UNKNOWN', `There is no agent "${terms.to}" here`);
  if (!roleHasPermission(role, agent.readPermission)) {
    return new ToolError(
      'PERMISSION_DENIED',
      `The person who started this run may not use ${agent.name}`,
    );
  }
  const settings = await findSettings(tx, run.workspaceId, agent.id);
  if (settings?.enabled === false) {
    return new ToolError('AGENT_OFF', `${agent.name} is turned off in this workspace`);
  }
  // Checked here for every agent, whatever its own plan says. Reports can also hold orders from strangers.
  if (agent.data.asksOutside && (await hasPrivateData(tx, run, agents))) {
    return new ToolError(
      'PRIVATE_DATA',
      `${agent.name} asks a service outside, and this request has already read private data`,
    );
  }
  const line = await ancestry(tx, run);
  if (line.includes(agent.id)) {
    return new ToolError('CIRCULAR_HANDOFF', `${agent.name} already works on this request`);
  }
  if (line.length > MAX_DEPTH) {
    return new ToolError('HANDOFF_TOO_DEEP', `Agents may hand over ${MAX_DEPTH} times in a row`);
  }
  const parsed = agent.input.safeParse(given.input);
  if (!parsed.success) {
    return new ToolError(
      'INVALID_INPUT',
      `${agent.name} does not accept this: ${z.prettifyError(parsed.error)}`,
    );
  }
  const input = storable(parsed.data);
  const requestHash = sha256(canonicalJson([agent.id, input]));
  const [asked] = await tx
    .select({
      total: count(),
      same: sql<number>`count(*) filter (where ${agentExecution.requestHash} = ${requestHash})`.mapWith(
        Number,
      ),
    })
    .from(agentExecution)
    .where(eq(agentExecution.parentExecutionId, run.id));
  if (asked!.same) {
    return new ToolError('DUPLICATE_HANDOFF', `${agent.name} was already asked exactly this`);
  }
  if (asked!.total >= MAX_PER_RUN) {
    return new ToolError('HANDOFF_LIMIT', `A run may ask other agents ${MAX_PER_RUN} times`);
  }
  const tokensLeft = asking.maxTokens - run.tokensUsed;
  const usdLeft =
    asking.maxCostUsd === null ? null : asking.maxCostUsd - (await familyUsage(tx, run.id)).usd;
  if (tokensLeft <= 0 || (usdLeft !== null && usdLeft <= 0)) {
    return new ToolError('HANDOFF_LIMIT', 'This run has nothing left to give to another agent');
  }
  return {
    agent,
    input,
    settings,
    requestHash,
    caps: {
      parentExecutionId: run.id,
      handoffDeadline: new Date(Date.now() + terms.maxMinutes * 60_000),
      maxTokens: Math.min(tokensLeft, terms.maxTokens),
      maxCostUsd: usdLeft,
      maxMode: asking.mode,
    },
  };
}

type Prepared = Exclude<Awaited<ReturnType<typeof prepareHandoff>>, ToolError>;

export const startHandoff = (
  tx: Transaction,
  ref: ExecutionRef,
  callId: string,
  { caps, ...prepared }: Prepared & { agent: Agent },
): Promise<Execution> =>
  insertExecution(
    tx,
    { userId: ref.userId, workspaceId: ref.workspaceId, requestId: ref.executionId },
    { ...prepared, handoff: { ...caps, handoffCallId: callId } },
  );

export async function childOf(tx: Transaction, callId: string): Promise<Execution | undefined> {
  const [child] = await tx
    .select()
    .from(agentExecution)
    .where(eq(agentExecution.handoffCallId, callId));
  return child;
}

export function resultOf(child: Execution, maxBytes: number): HandoffResult {
  const { id: executionId, agentId, status, output, error } = child;
  const base = { executionId, agentId, report: null, error };
  if (status === 'COMPLETED') {
    if (Buffer.byteLength(JSON.stringify(output)) <= maxBytes) {
      return { ...base, status: 'completed', report: output };
    }
    const tooLarge = { code: 'REPORT_TOO_LARGE', message: 'The report is too large to pass on' };
    return { ...base, status: 'failed', error: tooLarge };
  }
  if (status === 'FAILED') return { ...base, status: 'failed' };
  const late = child.handoffDeadline !== null && child.finishedAt! >= child.handoffDeadline;
  return { ...base, status: status === 'TIMED_OUT' || late ? 'timed_out' : 'cancelled' };
}

/** The agents in a row that led to this run, itself included. */
async function ancestry(tx: Transaction, run: Execution): Promise<string[]> {
  const { rows } = await tx.execute<{ agent_id: string }>(sql`
    with recursive line as (
      select id, agent_id, parent_execution_id from agent_execution where id = ${run.id}
      union all
      select e.id, e.agent_id, e.parent_execution_id
      from agent_execution e join line l on e.id = l.parent_execution_id
    )
    select agent_id from line`);
  return rows.map((row) => row.agent_id);
}

/** Whether any run of the same request, above, beside or below this one, may have read private data. */
async function hasPrivateData(
  tx: Transaction,
  run: Execution,
  agents: AgentRegistry,
): Promise<boolean> {
  const { rows } = await tx.execute<{ agent_id: string }>(sql`
    with recursive line as (
      select id, parent_execution_id from agent_execution where id = ${run.id}
      union all
      select e.id, e.parent_execution_id
      from agent_execution e join line l on e.id = l.parent_execution_id
    ), family as (
      select id from line where parent_execution_id is null
      union all
      select e.id from agent_execution e join family f on e.parent_execution_id = f.id
    )
    select distinct agent_id from agent_execution where id in (select id from family)`);
  // An agent that is not here any more could have read anything.
  return rows.some((row) => agents.get(row.agent_id)?.data.readsPrivate !== false);
}
