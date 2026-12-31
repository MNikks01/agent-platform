import { z } from 'zod';

/** One evaluation of an agent with a real model, on invented data. Written by `pnpm eval:…`. */
export const evaluationRun = z.strictObject({
  agentId: z.string(),
  agentVersion: z.string(),
  /** Fingerprints of the instructions the model got. A step that did not run is missing. Null: not recorded. */
  prompts: z.array(z.string()).nullable(),
  /** Fingerprint of the cases with what they expect. Null: not recorded. */
  dataset: z.string().nullable(),
  /** Fingerprint of the long texts in the agent's code. Missing: not recorded. */
  instructions: z.string().optional(),
  model: z.string(),
  finishedAt: z.iso.datetime(),
  /** The code that was tested, from `git describe`. "-dirty" means it had uncommitted changes. */
  commit: z.string(),
  /** Null when it was not measured, or when the model's price is not known. */
  tokens: z.number().int().min(0).nullable(),
  costMicroUsd: z.number().int().min(0).nullable(),
  cases: z
    .array(
      z.strictObject({
        name: z.string(),
        /** Of all tries. A case without problems passed every time. */
        problems: z.array(z.string()),
        /** How often it was tried, and how often it passed. Missing: once. */
        tries: z.number().int().min(2).optional(),
        passed: z.number().int().min(0).optional(),
        /** Over all tries. `repeated`: the same call with the same input once more. Missing: not recorded. */
        tools: z
          .strictObject({
            calls: z.number().int().min(0),
            failed: z.number().int().min(0),
            repeated: z.number().int().min(0),
          })
          .optional(),
        durationMs: z.number().int().min(0).optional(),
      }),
    )
    .min(1),
});
export type EvaluationRun = z.infer<typeof evaluationRun>;

/** `runs` holds the newest first. */
export const agentEvaluations = z.object({
  agentId: z.string(),
  name: z.string(),
  runs: z.array(evaluationRun),
});
export type AgentEvaluations = z.infer<typeof agentEvaluations>;
