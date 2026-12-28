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
