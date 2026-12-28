import { z } from 'zod';

/** Who decides that something is wrong: code, from what the cluster itself reports. */
export const clusterProblem = z.object({
  id: z.string(),
  kind: z.enum([
    'image_unavailable',
    'cannot_start',
    'out_of_memory',
    'crashing',
    'not_ready',
    'unschedulable',
    'evicted',
    'rollout_stuck',
    'service_without_pods',
    'autoscaling_inactive',
    'autoscaling_at_limit',
    'volume_unbound',
    'node_not_ready',
    'node_under_pressure',
    'node_full',
    'no_memory_limit',
  ]),
  /** `broken`: nothing serves. `degraded`: something still does. `advice`: works, but at risk. */
  level: z.enum(['broken', 'degraded', 'advice']),
  title: z.string(),
  resource: z.string(),
  facts: z.array(z.string()),
  /** The last lines a container wrote, without what looks like a secret. */
  log: z.object({ container: z.string(), lines: z.array(z.string()) }).nullable(),
  /** Written by the model. Empty when it said nothing about this problem. */
  likelyCause: z.string(),
  fix: z.array(z.string()),
  confirm: z.string(),
});
export type ClusterProblem = z.output<typeof clusterProblem>;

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
