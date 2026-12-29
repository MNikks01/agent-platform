import { z } from 'zod';
import { clusterProblem } from '../cluster-problem.ts';

const seenProblem = clusterProblem.pick({ kind: true, title: true, resource: true });

export const plannedChange = z.object({
  address: z.string(),
  action: z.enum(['create', 'update', 'delete', 'replace', 'forget']),
  level: z.enum(['critical', 'high', 'ordinary']),
  risks: z.array(z.string()),
  /** Names of what changes. Values are never kept, because a plan holds secrets in plain text. */
  changed: z.array(z.string()),
});
export type PlannedChange = z.output<typeof plannedChange>;

export const planReview = z.object({
  counts: z.object({
    create: z.number(),
    update: z.number(),
    delete: z.number(),
    replace: z.number(),
    forget: z.number(),
  }),
  changes: z.array(plannedChange),
  /** Less risky changes that did not fit. */
  left: z.number(),
  /** Changed by someone outside Terraform. */
  drift: z.array(z.object({ address: z.string(), changed: z.array(z.string()) })),
});
export type PlanReview = z.output<typeof planReview>;

const advised = z.object({ text: z.string(), command: z.string().nullable() });
/** How to bring out a new image, or go back. Written by code. Nothing of it was carried out. */
export const rollout = z.object({
  kind: z.enum(['deploy', 'rollback']),
  resource: z.string(),
  /** The present revision, and the one to go back to. */
  from: z.number().nullable(),
  to: z.number().nullable(),
  changes: z.array(z.object({ container: z.string(), before: z.string(), after: z.string() })),
  /** Names of what else differs from the earlier revision. Never values. */
  differs: z.array(z.string()),
  checks: z.array(
    z.object({ state: z.enum(['blocked', 'warning', 'unknown', 'ok']), text: z.string() }),
  ),
  /** Empty if something blocks it. */
  steps: z.array(advised),
  undo: z.array(advised),
});
export type Rollout = z.output<typeof rollout>;

/** A restart that a person asked for. Code writes all of it. */
export const restart = z.object({
  resource: z.string(),
  /** `not_done` also covers a request that was rejected or that nobody decided in time. */
  outcome: z.enum(['finished', 'unfinished', 'not_done']),
  text: z.string(),
  at: z.iso.datetime().nullable(),
  checks: rollout.shape.checks,
  /** Problems in the namespace before and after. Null if nothing was restarted. */
  problems: z
    .object({
      gone: z.array(seenProblem),
      still: z.array(seenProblem),
      added: z.array(seenProblem),
      isCertain: z.boolean(),
    })
    .nullable(),
});
export type Restart = z.output<typeof restart>;

export const devopsReport = z.object({
  request: z.string(),
  summary: z.string(),
  cluster: z
    .object({
      namespace: z.string(),
      checkedAt: z.iso.datetime(),
      workloads: z.number(),
      pods: z.number(),
      problems: z.array(clusterProblem),
    })
    .nullable(),
  plan: planReview.extend({ advice: z.array(z.string()) }).nullable(),
  /** Only when one was asked for. */
  rollout: rollout.optional(),
  /** Only when one was asked for. */
  restart: restart.optional(),
  /** Only when an earlier run was checked again. Code compares, by kind and resource. */
  since: z
    .object({
      executionId: z.uuid(),
      checkedAt: z.iso.datetime(),
      gone: z.array(seenProblem),
      still: z.array(seenProblem),
      added: z.array(seenProblem),
      /** False if part of the cluster could not be read, so that something gone may only be hidden. */
      isCertain: z.boolean(),
    })
    .optional(),
  unknowns: z.array(z.string()),
  followUps: z.array(z.string()),
});
export type DevopsReport = z.output<typeof devopsReport>;
