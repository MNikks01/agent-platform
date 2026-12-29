import type { ClusterProblem } from '@platform/contracts';
import { z } from 'zod';
import { withoutSecrets } from '../shared/signals.ts';

/**
 * Finds what is wrong in a Kubernetes cluster from what the cluster says about itself. The schemas
 * name every field we keep. Everything else is dropped, above all the values of environment variables.
 */

const text = z.string();
const names = z.record(text, text).nullish();
const meta = z.object({
  name: text,
  namespace: text.default(''),
  labels: names,
  /** The only one that is kept. Others can hold whole configurations. */
  annotations: z.object({ 'deployment.kubernetes.io/revision': text.nullish() }).nullish(),
  creationTimestamp: text.nullish(),
  generation: z.number().nullish(),
  deletionTimestamp: text.nullish(),
  ownerReferences: z
    .array(z.object({ kind: text, name: text, controller: z.boolean().nullish() }))
    .nullish(),
});
const conditions = z
  .array(
    z.object({
      type: text,
      status: text,
      reason: text.nullish(),
      message: text.nullish(),
      lastHeartbeatTime: text.nullish(),
    }),
  )
  .nullish();
const terminated = z
  .object({ exitCode: z.number(), reason: text.nullish(), finishedAt: text.nullish() })
  .nullish();
const container = z.object({
  name: text,
  readinessProbe: z.object({}).nullish(),
  resources: z.object({ requests: names, limits: names }).nullish(),
});
const containerStatus = z.object({
  name: text,
  image: text,
  ready: z.boolean(),
  restartCount: z.number(),
  state: z
    .object({
      waiting: z.object({ reason: text.nullish(), message: text.nullish() }).nullish(),
      running: z.object({ startedAt: text.nullish() }).nullish(),
      terminated,
    })
    .nullish(),
  lastState: z.object({ terminated }).nullish(),
});
/** Kept whole, but only to compare two of them. Nothing but names and images leaves the comparison. */
const template = z.object({
  metadata: z.object({ labels: names }).nullish(),
  spec: z
    .looseObject({
      containers: z.array(
        z.looseObject({
          name: text,
          image: text.nullish(),
          readinessProbe: z.object({}).nullish(),
        }),
      ),
    })
    .nullish(),
});
const workload = z.object({
  metadata: meta,
  spec: z.object({
    replicas: z.number().nullish(),
    template,
    strategy: z.object({ type: text.nullish() }).nullish(),
    paused: z.boolean().nullish(),
  }),
  status: z
    .object({
      observedGeneration: z.number().nullish(),
      availableReplicas: z.number().nullish(),
      numberAvailable: z.number().nullish(),
      conditions,
    })
    .nullish(),
});

export const clusterObjects = {
  pods: z.object({
    metadata: meta,
    spec: z.object({
      nodeName: text.nullish(),
      containers: z.array(container),
      initContainers: z.array(container).nullish(),
    }),
    status: z.object({
      phase: text.nullish(),
      reason: text.nullish(),
      message: text.nullish(),
      conditions,
      initContainerStatuses: z.array(containerStatus).nullish(),
      containerStatuses: z.array(containerStatus).nullish(),
    }),
  }),
  deployments: workload,
  statefulsets: workload,
  daemonsets: workload,
  replicasets: z.object({ metadata: meta, spec: z.object({ template }).nullish() }),
  services: z.object({
    metadata: meta,
    spec: z.object({ type: text.nullish(), selector: names }),
  }),
  endpointslices: z.object({
    metadata: meta,
    endpoints: z
      .array(z.object({ conditions: z.object({ ready: z.boolean().nullish() }).nullish() }))
      .nullish(),
  }),
  horizontalpodautoscalers: z.object({
    metadata: meta,
    spec: z.object({
      maxReplicas: z.number(),
      scaleTargetRef: z.object({ kind: text, name: text }),
    }),
    status: z.object({ conditions }).nullish(),
  }),
  persistentvolumeclaims: z.object({
    metadata: meta,
    spec: z.object({ storageClassName: text.nullish() }),
    status: z.object({ phase: text.nullish() }).nullish(),
  }),
  nodes: z.object({
    metadata: meta,
    status: z.object({ conditions, allocatable: names }),
  }),
  events: z.object({
    type: text.nullish(),
    reason: text.nullish(),
    message: text.nullish(),
    lastTimestamp: text.nullish(),
    eventTime: text.nullish(),
    involvedObject: z.object({
      kind: text.nullish(),
      name: text.nullish(),
      namespace: text.nullish(),
    }),
  }),
};
export type ClusterKind = keyof typeof clusterObjects;
export const CLUSTER_KINDS = Object.keys(clusterObjects) as ClusterKind[];
export type Snapshot = { [K in ClusterKind]: z.output<(typeof clusterObjects)[K]>[] };
type Pod = Snapshot['pods'][number];
type ContainerStatus = z.output<typeof containerStatus>;

export type Problem = Pick<ClusterProblem, 'kind' | 'level' | 'title' | 'resource' | 'facts'> & {
  /** Whose log may explain it. */
  logOf: { namespace: string; pod: string; container: string; previous: boolean } | null;
};

const TITLES: Record<ClusterProblem['kind'], string> = {
  image_unavailable: 'An image cannot be pulled',
  cannot_start: 'A container cannot be started',
  out_of_memory: 'A container runs out of memory',
  crashing: 'A container keeps stopping',
  not_ready: 'Pods run but are not ready',
  unschedulable: 'Pods find no node to run on',
  evicted: 'Pods were evicted',
  rollout_stuck: 'A rollout does not finish',
  service_without_pods: 'A service leads nowhere',
  autoscaling_inactive: 'Autoscaling does not work',
  autoscaling_at_limit: 'Autoscaling has reached its maximum',
  volume_unbound: 'A volume is not provided',
  node_not_ready: 'A node is not ready',
  node_under_pressure: 'A node is short of something',
  node_full: 'A node is almost fully reserved',
  no_memory_limit: 'Containers have no memory limit',
};
const LEVELS = ['broken', 'degraded', 'advice'] as const;
const IMAGE_REASONS = ['ImagePullBackOff', 'ErrImagePull', 'InvalidImageName', 'ErrImageNeverPull'];
const START_REASONS = ['CreateContainerConfigError', 'CreateContainerError', 'RunContainerError'];
const HOUR_MS = 3_600_000;
/** A container that has just started may still be warming up. */
const WARM_UP_MS = 30_000;
const FULL = 0.9;
const MAX_FACTS = 8;
const MAX_LISTED = 20;

const say = (message: string) => withoutSecrets(message).slice(0, 400);
const matches = (selector: Record<string, string>, labels: z.output<typeof names>) =>
  Object.entries(selector).every(([key, value]) => labels?.[key] === value);
const labelText = (labels: Record<string, string>) =>
  Object.entries(labels)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');

const UNITS: Record<string, number> = {
  m: 1e-3,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  Ki: 2 ** 10,
  Mi: 2 ** 20,
  Gi: 2 ** 30,
  Ti: 2 ** 40,
};
/** A Kubernetes quantity, such as 100m or 2Gi. Nothing or an unknown unit counts as zero. */
export function quantity(value: string | undefined): number {
  const [, number, unit = ''] = /^([\d.]+)([a-zA-Z]*)$/.exec(value ?? '') ?? [];
  return number === undefined ? 0 : Number(number) * (unit ? (UNITS[unit] ?? 0) : 1);
}

export function diagnose(cluster: Snapshot, now: number): Problem[] {
  const problems = new Map<string, Problem>();
  const add = (
    kind: Problem['kind'],
    level: Problem['level'],
    resource: string,
    facts: (string | false | null | undefined)[],
    logOf: Problem['logOf'] = null,
  ) => {
    const key = `${kind} ${resource}`;
    const problem = problems.get(key) ?? {
      kind,
      level,
      title: TITLES[kind],
      resource,
      facts: [],
      logOf,
    };
    const all = [...problem.facts, ...facts.flatMap((fact) => (fact ? [say(fact)] : []))];
    problem.facts = [...new Set(all)].slice(0, MAX_FACTS);
    problems.set(key, problem);
  };

  const latest = [...cluster.events]
    .filter(({ type }) => type === 'Warning')
    .sort((a, b) => timeOf(b) - timeOf(a));
  const eventsOf = (kind: string, { namespace, name }: { namespace: string; name: string }) => [
    ...new Set(
      latest
        .filter(
          ({ involvedObject: about }) =>
            about.kind === kind && about.name === name && (about.namespace ?? '') === namespace,
        )
        .flatMap(({ message }) => message ?? []),
    ),
  ];

  const owners = new Map(
    cluster.replicasets.map(({ metadata }) => [
      `${metadata.namespace}/${metadata.name}`,
      metadata.ownerReferences?.find(({ controller }) => controller),
    ]),
  );
  const workloads = new Map<string, Snapshot['deployments'][number]>(
    (['deployments', 'statefulsets', 'daemonsets'] as const).flatMap((kind) =>
      cluster[kind].map((item) => {
        const { namespace, name } = item.metadata;
        const type = {
          deployments: 'Deployment',
          statefulsets: 'StatefulSet',
          daemonsets: 'DaemonSet',
        };
        return [`${type[kind]} ${namespace}/${name}`, item] as const;
      }),
    ),
  );
  const nameOf = ({ metadata: { namespace, name, ownerReferences } }: Pod): string => {
    const owner = ownerReferences?.find(({ controller }) => controller);
    if (!owner) return `Pod ${namespace}/${name}`;
    const above =
      owner.kind === 'ReplicaSet' ? owners.get(`${namespace}/${owner.name}`) : undefined;
    return `${(above ?? owner).kind} ${namespace}/${(above ?? owner).name}`;
  };
  const servesStill = (resource: string) => {
    const status = workloads.get(resource)?.status;
    return status?.availableReplicas ?? status?.numberAvailable ?? 0;
  };

  const pods = cluster.pods.filter(
    ({ metadata, status }) => !metadata.deletionTimestamp && status.phase !== 'Succeeded',
  );
  for (const pod of pods) {
    const resource = nameOf(pod);
    const available = servesStill(resource);
    const level = available > 0 ? 'degraded' : 'broken';
    const still = available > 0 && `${available} other pods of it still serve`;
    const { namespace, name } = pod.metadata;
    const events = eventsOf('Pod', pod.metadata);

    if (pod.status.phase === 'Failed' && pod.status.reason === 'Evicted') {
      add('evicted', level, resource, [pod.status.message, still]);
      continue;
    }
    const scheduled = pod.status.conditions?.find(({ type }) => type === 'PodScheduled');
    if (scheduled?.status === 'False') {
      add('unschedulable', level, resource, [scheduled.message, still]);
      continue;
    }
    const statuses = [
      ...(pod.status.initContainerStatuses ?? []),
      ...(pod.status.containerStatuses ?? []),
    ];
    for (const status of statuses) {
      const found = judge(status, pod, now);
      if (!found) continue;
      const hasLog = found.kind !== 'image_unavailable' && found.kind !== 'cannot_start';
      add(
        found.kind,
        level,
        resource,
        [`Container ${status.name}: ${found.fact}`, ...events.slice(0, 2), still],
        hasLog ? { namespace, pod: name, container: status.name, previous: found.previous } : null,
      );
    }
  }

  const isExplained = (resource: string) =>
    [...problems.values()].some((problem) => problem.resource === resource);

  for (const [resource, { status }] of workloads) {
    const failing = status?.conditions?.find(
      ({ type, status: value }) =>
        (type === 'Progressing' && value === 'False') ||
        (type === 'ReplicaFailure' && value === 'True'),
    );
    if (failing && !isExplained(resource)) {
      const level = servesStill(resource) > 0 ? 'degraded' : 'broken';
      add('rollout_stuck', level, resource, [failing.message]);
    }
  }

  for (const { metadata, spec } of cluster.services) {
    const { namespace, name } = metadata;
    const selector = spec.selector ?? {};
    if (!Object.keys(selector).length || spec.type === 'ExternalName') continue;
    const ready = cluster.endpointslices.some(
      (slice) =>
        slice.metadata.namespace === namespace &&
        slice.metadata.labels?.['kubernetes.io/service-name'] === name &&
        // Not saying means ready.
        slice.endpoints?.some(({ conditions: state }) => state?.ready !== false),
    );
    if (ready) continue;
    const own = pods.filter(
      (pod) => pod.metadata.namespace === namespace && matches(selector, pod.metadata.labels),
    );
    const resource = `Service ${namespace}/${name}`;
    const lead = `It selects pods with ${labelText(selector)}`;
    const explained = [...new Set(own.map(nameOf))].filter(isExplained);
    if (explained.length) {
      // The same trouble seen from the other side: said once, where its cause is.
      for (const problem of problems.values()) {
        if (explained.includes(problem.resource) && problem.facts.length < MAX_FACTS) {
          problem.facts.push(`${resource} has no ready pod because of this`);
        }
      }
      continue;
    }
    if (own.length) {
      add('service_without_pods', 'broken', resource, [lead, `None of the ${own.length} is ready`]);
      continue;
    }
    const asleep = [...workloads].find(
      ([, item]) =>
        item.metadata.namespace === namespace &&
        item.spec.replicas === 0 &&
        matches(selector, item.spec.template.metadata?.labels),
    );
    const others = new Set(
      pods
        .filter((pod) => pod.metadata.namespace === namespace)
        .flatMap(({ metadata: { labels } }) => {
          const same = Object.keys(selector).flatMap((key) =>
            labels?.[key] ? [[key, labels[key]]] : [],
          );
          return same.length ? [labelText(Object.fromEntries(same) as Record<string, string>)] : [];
        }),
    );
    add('service_without_pods', asleep ? 'advice' : 'broken', resource, [
      lead,
      asleep ? `${asleep[0]} is scaled to 0` : 'No pod has these labels',
      !asleep && others.size > 0 && `Pods here have ${[...others].slice(0, 5).join('; ')}`,
    ]);
  }

  for (const { metadata, spec, status } of cluster.horizontalpodautoscalers) {
    const { namespace, name } = metadata;
    const resource = `HorizontalPodAutoscaler ${namespace}/${name}`;
    const target = `${spec.scaleTargetRef.kind} ${namespace}/${spec.scaleTargetRef.name}`;
    const broken = status?.conditions?.find(
      ({ type, status: value, reason }) =>
        (type === 'ScalingActive' || type === 'AbleToScale') &&
        value === 'False' &&
        reason !== 'ScalingDisabled',
    );
    if (broken) {
      const unmeasured = pods
        .filter((pod) => nameOf(pod) === target)
        .flatMap((pod) => pod.spec.containers)
        .filter(({ resources }) => !resources?.requests?.cpu);
      add('autoscaling_inactive', 'degraded', resource, [
        `It scales ${target}`,
        broken.message,
        unmeasured[0] &&
          `Container ${unmeasured[0].name} requests no CPU, which a CPU target is measured against`,
      ]);
    }
    const limited = status?.conditions?.find(
      ({ type, status: value, reason }) =>
        type === 'ScalingLimited' && value === 'True' && reason === 'TooManyReplicas',
    );
    if (limited) {
      add('autoscaling_at_limit', 'advice', resource, [
        `It wants more than the allowed ${spec.maxReplicas} pods of ${target}`,
      ]);
    }
  }

  for (const { metadata, spec, status } of cluster.persistentvolumeclaims) {
    if (status?.phase !== 'Pending') continue;
    const events = eventsOf('PersistentVolumeClaim', metadata);
    // Many storage classes wait for the first pod on purpose. Only a complaint is a problem.
    if (!events.length) continue;
    const { namespace, name } = metadata;
    add('volume_unbound', 'broken', `PersistentVolumeClaim ${namespace}/${name}`, [
      `Storage class: ${spec.storageClassName ?? 'the default one'}`,
      ...events.slice(0, 2),
    ]);
  }

  for (const { metadata, status } of cluster.nodes) {
    const resource = `Node ${metadata.name}`;
    for (const { type, status: value, message } of status.conditions ?? []) {
      if (type === 'Ready' && value !== 'True')
        add('node_not_ready', 'broken', resource, [message]);
      if (type.endsWith('Pressure') && value === 'True') {
        add('node_under_pressure', 'degraded', resource, [message]);
      }
    }
    for (const measure of ['cpu', 'memory']) {
      const total = quantity(status.allocatable?.[measure]);
      const reserved = pods
        // One that failed or was evicted keeps its node's name, but reserves nothing any more.
        .filter(
          ({ spec, status: { phase } }) => spec.nodeName === metadata.name && phase !== 'Failed',
        )
        .flatMap(({ spec }) => spec.containers)
        .reduce((sum, { resources }) => sum + quantity(resources?.requests?.[measure]), 0);
      if (total > 0 && reserved / total > FULL) {
        const share = Math.round((reserved / total) * 100);
        add('node_full', 'advice', resource, [`${share} % of its ${measure} is reserved by pods`]);
      }
    }
  }

  const unlimited = new Set(
    pods
      .filter(
        ({ metadata, spec }) =>
          metadata.namespace !== 'kube-system' &&
          spec.containers.some(({ resources }) => !resources?.limits?.memory),
      )
      .map(nameOf),
  );
  if (unlimited.size) {
    const listed = [...unlimited].slice(0, MAX_LISTED);
    add(
      'no_memory_limit',
      'advice',
      `${unlimited.size} workload${unlimited.size === 1 ? '' : 's'}`,
      ['One of them can use up the memory of its node', listed.join(', ')],
    );
  }

  return [...problems.values()].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
}

const timeOf = ({ lastTimestamp, eventTime }: Snapshot['events'][number]) =>
  Date.parse(lastTimestamp ?? eventTime ?? '') || 0;

function judge(
  status: ContainerStatus,
  pod: Pod,
  now: number,
): { kind: Problem['kind']; fact: string; previous: boolean } | undefined {
  const { waiting, running } = status.state ?? {};
  const reason = waiting?.reason ?? '';
  if (IMAGE_REASONS.includes(reason)) {
    const fact = `image ${status.image} cannot be pulled. ${waiting?.message ?? ''}`;
    return { kind: 'image_unavailable', fact, previous: false };
  }
  if (START_REASONS.includes(reason)) {
    return { kind: 'cannot_start', fact: waiting?.message ?? reason, previous: false };
  }
  const { containers, initContainers } = pod.spec;
  const spec = [...containers, ...(initContainers ?? [])].find(({ name }) => name === status.name);
  const current = status.state?.terminated;
  const last = current ?? status.lastState?.terminated;
  const isRecent = now - (Date.parse(last?.finishedAt ?? '') || 0) < HOUR_MS;
  // One that recovered long ago is history, not a problem.
  if (last && (last.exitCode !== 0 || status.restartCount > 0) && (!status.ready || isRecent)) {
    const often = `stopped with exit code ${last.exitCode}, started again ${status.restartCount} times`;
    // While it waits or runs again, the interesting log is that of the run before.
    const previous = !current && status.restartCount > 0;
    if (last.reason === 'OOMKilled') {
      const limit = spec?.resources?.limits?.memory ?? 'none, so the node ran out';
      const fact = `was killed for using more memory than allowed (limit: ${limit}), started again ${status.restartCount} times`;
      return { kind: 'out_of_memory', fact, previous };
    }
    if (last.exitCode !== 0 || !status.ready) return { kind: 'crashing', fact: often, previous };
  }
  const age = now - (Date.parse(running?.startedAt ?? '') || now);
  if (running && !status.ready && spec?.readinessProbe && age > WARM_UP_MS) {
    const fact = `runs for ${Math.round(age / 1000)} seconds, and its readiness probe fails`;
    return { kind: 'not_ready', fact, previous: false };
  }
  return undefined;
}

/** Nodes report at least every five minutes, also when nothing changed. */
const HEARTBEAT_MINUTES = 10;

/** Says which answers of the cluster are older than they look. */
export function staleness(
  { nodes, deployments, statefulsets, daemonsets }: Snapshot,
  now: number,
): string[] {
  const notes: string[] = [];
  const heartbeats = nodes.flatMap(({ status }) =>
    (status.conditions ?? []).flatMap(({ lastHeartbeatTime }) => {
      const time = Date.parse(lastHeartbeatTime ?? '');
      return Number.isNaN(time) ? [] : [time];
    }),
  );
  const minutes = heartbeats.length ? Math.floor((now - Math.max(...heartbeats)) / 60_000) : 0;
  if (minutes >= HEARTBEAT_MINUTES) {
    notes.push(
      `No node has reported for ${minutes} minutes. What the cluster says about pods may be that old.`,
    );
  }
  const behind = [...deployments, ...statefulsets, ...daemonsets].filter(
    ({ metadata, status }) => (metadata.generation ?? 0) > (status?.observedGeneration ?? Infinity),
  );
  if (behind.length) {
    const names = behind
      .slice(0, 5)
      .map(({ metadata }) => `${metadata.namespace}/${metadata.name}`);
    notes.push(
      `The cluster has not yet acted on the latest change to ${names.join(', ')}${behind.length > 5 ? ` and ${behind.length - 5} more` : ''}. Their state is from before it.`,
    );
  }
  return notes;
}
