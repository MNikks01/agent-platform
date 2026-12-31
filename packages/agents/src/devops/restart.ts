import { defineTool, ToolError } from '@platform/agent-runtime';
import { restart as restartReport } from '@platform/contracts';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { MonitoringContext } from '../shared/monitoring.ts';

/**
 * The only change this agent can make: it replaces the pods of one workload that a person named. Code
 * alone decides what happens here. No model is asked, so none can choose what is restarted.
 */

export const RESTARTABLE = ['deployment', 'statefulset', 'daemonset'] as const;
export interface Workload {
  kind: (typeof RESTARTABLE)[number];
  namespace: string;
  name: string;
}

/** Uses a connection of its own, whose account may do more than read. */
export interface ClusterChanges {
  connected: (context: MonitoringContext) => Promise<boolean>;
  read: (workload: Workload, context: MonitoringContext) => Promise<unknown>;
  /**
   * Sets these annotations on the pod template, so that Kubernetes replaces the pods. Throws the
   * ToolError `CONFLICT` if the workload is not at `resourceVersion` any more, and anything but a
   * ToolError if nobody knows whether it happened.
   */
  annotatePods: (
    workload: Workload & { uid: string; resourceVersion: string; annotations: Labels },
    context: MonitoringContext,
  ) => Promise<void>;
}
type Labels = Record<string, string>;

const KEY = 'agent-platform/restart';
/** The one `kubectl rollout restart` sets, so that other tools show the restart too. */
const TIME = 'kubectl.kubernetes.io/restartedAt';
const TRIES = 5;
const POLL_MS = 3_000;
const FOLLOW_MS = 4 * 60_000;

const count = z.number().nullish();
/** Names what is kept. Everything else is dropped, above all values of environment variables. */
const workloadObject = z.object({
  metadata: z.object({
    uid: z.string(),
    resourceVersion: z.string(),
    generation: z.number(),
    deletionTimestamp: z.string().nullish(),
  }),
  spec: z.object({
    replicas: count,
    paused: z.boolean().nullish(),
    strategy: z.object({ type: z.string().nullish() }).nullish(),
    updateStrategy: z
      .object({
        type: z.string().nullish(),
        rollingUpdate: z.object({ partition: count }).nullish(),
      })
      .nullish(),
    template: z.object({
      metadata: z
        .object({
          annotations: z
            .object({ [KEY]: z.string().optional(), [TIME]: z.string().optional() })
            .nullish(),
        })
        .nullish(),
    }),
  }),
  status: z
    .object({
      observedGeneration: count,
      replicas: count,
      updatedReplicas: count,
      readyReplicas: count,
      availableReplicas: count,
      desiredNumberScheduled: count,
      updatedNumberScheduled: count,
      numberAvailable: count,
      conditions: z.array(z.object({ type: z.string(), reason: z.string().nullish() })).nullish(),
    })
    .nullish(),
});
type Found = z.output<typeof workloadObject>;
type Checks = z.output<typeof restartReport>['checks'];

const LABEL = { deployment: 'Deployment', statefulset: 'StatefulSet', daemonset: 'DaemonSet' };
/** The same words as in the list of problems. */
export const resourceOf = ({ kind, namespace, name }: Workload) =>
  `${LABEL[kind]} ${namespace}/${name}`;

/** Where the replacement stands, by the same numbers as `kubectl rollout status`. */
export function progress(kind: Workload['kind'], { metadata, spec, status }: Found) {
  const wanted =
    kind === 'daemonset' ? (status?.desiredNumberScheduled ?? 0) : (spec.replicas ?? 1);
  const updated =
    (kind === 'daemonset' ? status?.updatedNumberScheduled : status?.updatedReplicas) ?? 0;
  const working =
    {
      deployment: status?.availableReplicas,
      statefulset: status?.readyReplicas,
      daemonset: status?.numberAvailable,
    }[kind] ?? 0;
  const isSeen = (status?.observedGeneration ?? 0) >= metadata.generation;
  const oldLeft = kind === 'deployment' && (status?.replicas ?? 0) > updated;
  return {
    wanted,
    updated: isSeen ? updated : 0,
    working,
    isFinished: isSeen && updated >= wanted && working >= wanted && !oldLeft,
    gaveUp:
      isSeen &&
      kind === 'deployment' &&
      !!status?.conditions?.some(({ reason }) => reason === 'ProgressDeadlineExceeded'),
  };
}

/** What a person should know before approving. Anything `blocked` means that nobody is asked. */
export function restartChecks(kind: Workload['kind'], found: Found): Checks {
  const { metadata, spec } = found;
  const checks: Checks = [];
  const check = (state: Checks[number]['state'], text: string) => checks.push({ state, text });
  const { wanted, isFinished } = progress(kind, found);
  if (metadata.deletionTimestamp) check('blocked', 'It is being deleted.');
  if (spec.paused) check('blocked', 'It is paused, so Kubernetes would replace nothing.');
  if (spec.updateStrategy?.type === 'OnDelete') {
    check('blocked', 'Its pods are only replaced when somebody deletes them.');
  }
  if (spec.updateStrategy?.rollingUpdate?.partition) {
    check('blocked', 'It is set to replace only a part of its pods.');
  }
  if (!wanted) check('blocked', 'It has no pods that could be restarted.');
  if (!isFinished) {
    check('warning', 'Not all of its pods are up to date and working at the moment.');
  }
  if (spec.strategy?.type === 'Recreate') {
    check('warning', 'All pods stop before new ones start, so it will not answer for a while.');
  } else if (kind === 'daemonset') {
    check('warning', 'On each machine the old pod stops before the new one starts.');
  } else if (kind === 'statefulset' && wanted === 1) {
    check('warning', 'Its only pod stops before the new one starts, so it will not answer then.');
  } else if (wanted) {
    check('ok', `${wanted} ${wanted === 1 ? 'pod is' : 'pods are'} replaced step by step.`);
  }
  check('unknown', 'What the pods keep only in memory or on their own disk is lost.');
  return checks;
}

const workload = z.object({
  kind: z.enum(RESTARTABLE),
  namespace: z.string(),
  name: z.string(),
});
/** The approval holds for the workload as it was checked, not for whatever it becomes meanwhile. */
const checkedWorkload = workload.extend({ uid: z.string(), generation: z.number() });

export function restartTools(changes: ClusterChanges) {
  const read = async (of: Workload, context: MonitoringContext) => {
    const parsed = workloadObject.safeParse(await changes.read(of, context));
    if (parsed.success) return parsed.data;
    throw new ToolError('ANSWER_UNKNOWN', `${resourceOf(of)} could not be understood`);
  };
  const common = { permission: 'execution:run', maxOutputBytes: 10_000 } as const;

  const check = defineTool({
    ...common,
    name: 'cluster.check_restart',
    description: 'Reads one workload and says what speaks against restarting it.',
    version: '1',
    risk: 'low',
    effect: 'reads',
    repeatable: true,
    maxPerMinute: 20,
    timeoutMs: 60_000,
    input: workload,
    output: z.object({
      uid: z.string(),
      generation: z.number(),
      checks: restartReport.shape.checks,
    }),
    target: resourceOf,
    async execute(of, context) {
      if (!(await changes.connected(context))) {
        throw new ToolError(
          'NOT_CONNECTED',
          'No connection for restarts is set up. An owner or admin can add one in Settings',
        );
      }
      const found = await read(of, context);
      const { uid, generation } = found.metadata;
      return { uid, generation, checks: restartChecks(of.kind, found) };
    },
  });

  const restart = defineTool({
    ...common,
    name: 'cluster.restart',
    description: 'Restarts one workload that you named: Kubernetes replaces its pods.',
    version: '1',
    risk: 'high',
    effect: 'changes',
    repeatable: false,
    maxPerMinute: 5,
    timeoutMs: 60_000,
    input: checkedWorkload,
    output: z.object({ at: z.iso.datetime() }),
    target: resourceOf,
    async execute({ uid, generation, ...of }, context) {
      const at = new Date().toISOString();
      for (let left = TRIES; ; left--) {
        const { metadata } = await read(of, context);
        if (metadata.uid !== uid || metadata.generation !== generation) {
          throw new ToolError(
            'WORKLOAD_CHANGED',
            `${resourceOf(of)} was changed after it was checked, so nothing was done`,
          );
        }
        const { resourceVersion } = metadata;
        const annotations = { [KEY]: context.idempotencyKey, [TIME]: at };
        try {
          await changes.annotatePods({ ...of, uid, resourceVersion, annotations }, context);
          return { at };
        } catch (error) {
          // The status of a failing workload changes all the time. Kubernetes did nothing then.
          const isConflict = error instanceof ToolError && error.code === 'CONFLICT';
          if (!isConflict || left <= 1) throw error;
        }
      }
    },
    async findOutcome(of, context) {
      const { spec } = await read(of, context);
      const { [KEY]: key, [TIME]: at } = spec.template.metadata?.annotations ?? {};
      return key === context.idempotencyKey && at ? { output: { at } } : undefined;
    },
  });

  const follow = defineTool({
    ...common,
    name: 'cluster.follow_restart',
    description: 'Watches for up to 4 minutes whether the new pods work.',
    version: '1',
    risk: 'low',
    effect: 'reads',
    repeatable: true,
    maxPerMinute: 20,
    timeoutMs: FOLLOW_MS + 60_000,
    input: workload,
    output: z.object({ isFinished: z.boolean(), text: z.string() }),
    target: resourceOf,
    async execute(of, context) {
      const end = Date.now() + FOLLOW_MS;
      for (;;) {
        const now = progress(of.kind, await read(of, context));
        if (now.isFinished) {
          return { isFinished: true, text: `All ${now.wanted} pods are new and working.` };
        }
        if (now.gaveUp || Date.now() > end) {
          const why = now.gaveUp
            ? 'Kubernetes gave up waiting'
            : 'It is not finished after 4 minutes';
          return {
            isFinished: false,
            text: `${why}: of ${now.wanted} pods, ${now.updated} are new and ${now.working} work.`,
          };
        }
        await delay(POLL_MS, undefined, { signal: context.signal });
      }
    },
  });
  return { check, restart, follow };
}
