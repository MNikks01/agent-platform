import { z } from 'zod';
import { workspaceParams } from './api.ts';
import { MODES } from './policy.ts';

/** What a workspace sets for one agent. Limits can only be tighter than the agent's own. */
export const agentSettingsInput = z.object({
  /** Off means that no new run starts. Runs in progress go on until someone cancels them. */
  enabled: z.boolean(),
  /** What it may do. A stricter one also applies to runs in progress. */
  mode: z.enum(MODES),
  /** Every run uses this model. Null leaves the choice to the person who starts it. */
  model: z
    .string()
    .trim()
    .max(100)
    .regex(/^[\w-]+\/\S+$/, 'Use provider/model, such as anthropic/claude-sonnet-5-6')
    .nullable(),
  maxTokens: z.number().int().min(1_000).max(10_000_000).nullable(),
  maxMinutes: z.number().int().min(1).max(600).nullable(),
  /** Estimated from list prices. Models without a known price are not counted. */
  maxCostUsd: z.number().min(0.01).max(10_000).nullable(),
});
/** `version` is the one that was changed, so nobody overwrites a change they have not seen. */
export const agentSettingsChange = agentSettingsInput.extend({ version: z.number().int().min(0) });
export const agentSettings = agentSettingsInput.extend({
  agentId: z.string(),
  /** Grows with each change. 0 means that nothing was ever set. */
  version: z.number(),
  changedAt: z.iso.datetime().nullable(),
});
export type AgentSettings = z.infer<typeof agentSettings>;
export const agentSettingsParams = workspaceParams.extend({ agentId: z.string().max(100) });
