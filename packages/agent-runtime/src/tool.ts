import type { Effect, Permission, RiskLevel } from '@platform/contracts';
import type { z } from 'zod';

export interface ToolContext {
  workspaceId: string;
  userId: string;
  signal: AbortSignal;
  /** Stays the same if this call is repeated after a crash. Pass it to services that accept one. */
  idempotencyKey: string;
}

export interface ToolDefinition<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  name: string;
  /** Change it whenever behaviour changes: approvals are bound to it. */
  version: string;
  description: string;
  /** Never declare a secret here. Inputs are stored and shown; adapters look credentials up. */
  input: I;
  /** Plain JSON without transforms: a recorded result is parsed again when a step repeats. */
  output: O;
  /** Checked against the current role of the person who started the run, before every call. */
  permission: Permission;
  /** With `effect` and the mode of the agent, decides whether a call runs, waits or is refused. */
  risk: RiskLevel;
  /** Say `reads` only if nothing outside this process can differ afterwards. */
  effect: Effect;
  /** True only if doing it twice is the same as doing it once. Decides what a crash means. */
  repeatable: boolean;
  timeoutMs: number;
  maxOutputBytes: number;
  /** Calls per minute and workspace. */
  maxPerMinute: number;
  /** What the call acts on, for people reading an approval or the audit log. */
  target(input: z.output<I>): string;
  /**
   * Throw ToolError when the operation certainly did not happen. Any other error from a tool that is
   * not repeatable means nobody knows, and the run stops for a person to look.
   */
  execute(input: z.output<I>, context: ToolContext): Promise<z.input<O>>;
}

export function defineTool<I extends z.ZodType, O extends z.ZodType>(
  tool: ToolDefinition<I, O>,
): ToolDefinition<I, O> {
  return tool;
}
