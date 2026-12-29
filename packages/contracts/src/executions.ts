import { z } from 'zod';
import { workspaceParams } from './api.ts';
import { EFFECTS, MODES } from './policy.ts';
import { PERMISSIONS } from './roles.ts';

export const EXECUTION_STATUSES = [
  'QUEUED',
  'RUNNING',
  'WAITING_FOR_APPROVAL',
  /** Another agent works for this run. No worker is held meanwhile. */
  'WAITING_FOR_AGENT',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const TOOL_STATUSES = [
  'PENDING_APPROVAL',
  'STARTED',
  'SUCCEEDED',
  'FAILED',
  'DENIED',
  /** The call may or may not have taken effect. A person has to look. */
  'UNKNOWN',
] as const;
export const APPROVAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
] as const;
export const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const EVENT_TYPES = [
  'execution.queued',
  'execution.started',
  'execution.waiting',
  'execution.recovered',
  'execution.cancel_requested',
  'execution.completed',
  'execution.failed',
  'execution.cancelled',
  'execution.timed_out',
  'step.completed',
  'tool.started',
  'tool.succeeded',
  'tool.failed',
  'tool.denied',
  'tool.outcome_unknown',
  'approval.requested',
  'approval.decided',
  'model.responded',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

const timestamp = z.iso.datetime();
const failure = z.object({ code: z.string(), message: z.string() });

export const agentSummary = z.object({
  id: z.string(),
  version: z.string(),
  name: z.string(),
  description: z.string(),
  isFor: z.array(z.string()),
  isNotFor: z.array(z.string()),
  /** What a role needs to start it and to see its runs. */
  readPermission: z.enum(PERMISSIONS),
  /** What it may do where a workspace has set nothing. */
  defaultMode: z.enum(MODES),
  /** JSON Schema of the input the agent accepts. */
  inputSchema: z.record(z.string(), z.unknown()),
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      risk: z.enum(RISK_LEVELS),
      effect: z.enum(EFFECTS),
    }),
  ),
  limits: z.record(z.string(), z.number()),
});

export const executionInput = z.object({ agentId: z.string().max(100), input: z.unknown() });
export const idempotencyHeaders = z.object({
  'idempotency-key': z.string().min(1).max(200).optional(),
});
export const executionParams = workspaceParams.extend({ executionId: z.uuid() });
export const approvalParams = workspaceParams.extend({ approvalId: z.uuid() });

export const execution = z.object({
  id: z.uuid(),
  agentId: z.string(),
  agentVersion: z.string(),
  status: z.enum(EXECUTION_STATUSES),
  currentStep: z.string(),
  initiatedBy: z.uuid(),
  /** The run that asked for this one, if an agent did. */
  parentExecutionId: z.uuid().nullable(),
  input: z.unknown(),
  output: z.unknown(),
  error: failure.nullable(),
  usage: z.object({
    steps: z.number(),
    toolCalls: z.number(),
    tokens: z.number(),
    /** Null when a model without a known price was used. */
    estimatedCostUsd: z.number().nullable(),
    activeMs: z.number(),
  }),
  cancelRequested: z.boolean(),
  createdAt: timestamp,
  startedAt: timestamp.nullable(),
  finishedAt: timestamp.nullable(),
});

export const toolExecution = z.object({
  id: z.uuid(),
  tool: z.string(),
  target: z.string(),
  status: z.enum(TOOL_STATUSES),
  input: z.unknown(),
  output: z.unknown(),
  error: failure.nullable(),
  startedAt: timestamp.nullable(),
  finishedAt: timestamp.nullable(),
});
export const executionDetail = execution.extend({ toolExecutions: z.array(toolExecution) });

export const executionEvent = z.object({
  sequence: z.number().int(),
  type: z.enum(EVENT_TYPES),
  payload: z.record(z.string(), z.unknown()),
  createdAt: timestamp,
});
export type ExecutionEvent = z.infer<typeof executionEvent>;

export const approval = z.object({
  id: z.uuid(),
  executionId: z.uuid(),
  tool: z.string(),
  risk: z.enum(RISK_LEVELS),
  target: z.string(),
  /** Exactly what will run. */
  parameters: z.unknown(),
  /** The agent's own words. Not verified. */
  agentReason: z.string(),
  expectedImpact: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  requestedBy: z.uuid(),
  decidedBy: z.uuid().nullable(),
  comment: z.string().nullable(),
  createdAt: timestamp,
  expiresAt: timestamp,
  decidedAt: timestamp.nullable(),
  consumedAt: timestamp.nullable(),
});
export const approvalDecision = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional(),
});

export const usageSummary = z.object({
  since: timestamp,
  executions: z.record(z.enum(EXECUTION_STATUSES), z.number()),
  models: z.array(
    z.object({
      model: z.string(),
      calls: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      /** Calls without an answer. The cost counts the most that each can have cost, the tokens do not. */
      unanswered: z.number(),
      estimatedCostUsd: z.number().nullable(),
    }),
  ),
  agents: z.array(
    z.object({
      /** Null adds up the agents whose runs the reader may not see. */
      agentId: z.string().nullable(),
      runs: z.number(),
      completed: z.number(),
      failed: z.number(),
      tokens: z.number(),
      estimatedCostUsd: z.number().nullable(),
      lastRunAt: timestamp,
    }),
  ),
  /** Every day of the period, in UTC, also those without a run. */
  days: z.array(
    z.object({
      day: z.iso.date(),
      runs: z.number(),
      failed: z.number(),
      /** Calls whose price is not known are left out. */
      estimatedCostUsd: z.number(),
    }),
  ),
  /** What counts against the monthly budget. */
  spentThisMonthUsd: z.number(),
});
