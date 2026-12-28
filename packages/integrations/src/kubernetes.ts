import { ToolError } from '@platform/agent-runtime';
import type { Cluster, ClusterKind } from '@platform/agents/devops';
import { z } from 'zod';
import type { Connection, Connections } from './connections.ts';
import { readBytes, readJson } from './http.ts';

/** Only these paths are ever asked for, and only with GET. Secrets and config maps are not among them. */
const GROUPS: Record<ClusterKind, string> = {
  pods: '/api/v1',
  services: '/api/v1',
  persistentvolumeclaims: '/api/v1',
  nodes: '/api/v1',
  events: '/api/v1',
  deployments: '/apis/apps/v1',
  statefulsets: '/apis/apps/v1',
  daemonsets: '/apis/apps/v1',
  replicasets: '/apis/apps/v1',
  endpointslices: '/apis/discovery.k8s.io/v1',
  horizontalpodautoscalers: '/apis/autoscaling/v2',
};
const PAGE = 250;
const MAX_PAGES = 4;
const LOG_LINES = 60;
const LOG_BYTES = 20_000;

const page = z.object({
  items: z.array(z.unknown()).nullable(),
  metadata: z.object({ continue: z.string().optional() }),
});

/** Reads from the Kubernetes cluster that each workspace has connected. */
export function createCluster(options: {
  /** Asked for every call, so a removed connection stops working at once. */
  connections: (context: { workspaceId: string; userId: string }) => Promise<Connections>;
  isInternal: (address: string) => boolean;
}): Cluster {
  const { connections, isInternal } = options;
  const open = async (context: { workspaceId: string; userId: string; signal: AbortSignal }) => {
    const connection: Connection | undefined = (await connections(context)).kubernetes;
    if (!connection) throw new ToolError('NOT_CONNECTED', 'the cluster is no longer connected');
    const { workspaceId, signal } = context;
    return { kind: 'kubernetes' as const, workspaceId, connection, isInternal, signal };
  };
  return {
    connected: async (context) => (await connections(context)).kubernetes !== undefined,

    async list(kind, namespace, context) {
      const base = await open(context);
      // Nodes belong to no namespace.
      const scope =
        namespace && kind !== 'nodes' ? `/namespaces/${encodeURIComponent(namespace)}` : '';
      const items: unknown[] = [];
      let next: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        const parameters = { limit: String(PAGE), ...(next && { continue: next }) };
        const answer = await readJson(
          { ...base, path: `${GROUPS[kind]}${scope}/${kind}`, parameters },
          page,
        );
        items.push(...(answer.items ?? []));
        next = answer.metadata.continue;
        if (!next) return { items, complete: true };
      }
      return { items, complete: false };
    },

    async log({ namespace, pod, container, previous }, context) {
      const [space, name] = [namespace, pod].map(encodeURIComponent);
      const body = await readBytes({
        ...(await open(context)),
        path: `/api/v1/namespaces/${space}/pods/${name}/log`,
        parameters: {
          container,
          previous: String(previous),
          tailLines: String(LOG_LINES),
          limitBytes: String(LOG_BYTES),
        },
      });
      return body.toString('utf8');
    },
  };
}
