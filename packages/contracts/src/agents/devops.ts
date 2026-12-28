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
