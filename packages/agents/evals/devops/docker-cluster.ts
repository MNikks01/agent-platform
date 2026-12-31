import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

/** A real, disposable Kubernetes (k3s) in one container, reached the way an agent would: as a reader. */
const K3S =
  'rancher/k3s:v1.37.4-k3s1@sha256:df13d70f3ae9f8b4fc60516ef6c78d6f7da7367e41016611ed9a7f2e9b804f9a';
const run = promisify(execFile);

/** What the documentation tells people to create: `view` reads no secrets, and nodes come on top. */
const READER = [
  { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'reader', namespace: 'default' } },
  {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRole',
    metadata: { name: 'read-nodes' },
    rules: [{ apiGroups: [''], resources: ['nodes'], verbs: ['get', 'list'] }],
  },
  ...['view', 'read-nodes'].map((role) => ({
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRoleBinding',
    metadata: { name: `reader-${role}` },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role },
    subjects: [{ kind: 'ServiceAccount', name: 'reader', namespace: 'default' }],
  })),
];

/** What the runbook tells people to create for restarts: these two verbs on these three kinds. */
const RESTARTER = [
  {
    apiVersion: 'v1',
    kind: 'ServiceAccount',
    metadata: { name: 'restarter', namespace: 'default' },
  },
  {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRole',
    metadata: { name: 'restart-workloads' },
    rules: [
      {
        apiGroups: ['apps'],
        resources: ['deployments', 'statefulsets', 'daemonsets'],
        verbs: ['get', 'patch'],
      },
    ],
  },
  {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRoleBinding',
    metadata: { name: 'restarter' },
    roleRef: {
      apiGroup: 'rbac.authorization.k8s.io',
      kind: 'ClusterRole',
      name: 'restart-workloads',
    },
    subjects: [{ kind: 'ServiceAccount', name: 'restarter', namespace: 'default' }],
  },
];

export async function startCluster(cases: { namespace: string; objects: object[] }[]) {
  const name = `devops-${randomUUID()}`;
  const stop = async () => {
    await run('docker', ['rm', '--force', '--volumes', name]);
  };
  const kubectl = async (...args: string[]) =>
    (await run('docker', ['exec', name, 'kubectl', ...args])).stdout;
  const apply = (items: object[]) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn('docker', ['exec', '-i', name, 'kubectl', 'apply', '-f', '-'], {
        stdio: ['pipe', 'ignore', 'inherit'],
      });
      child
        .on('error', reject)
        .on('exit', (code) =>
          code === 0 ? resolve() : reject(new Error(`kubectl apply ended with ${code}`)),
        );
      child.stdin.end(JSON.stringify({ apiVersion: 'v1', kind: 'List', items }));
    });
  try {
    await run('docker', [
      ...['run', '-d', '--name', name, '--privileged', '--tmpfs', '/run', '--tmpfs', '/var/run'],
      ...['-p', '127.0.0.1::6443', K3S, 'server', '--tls-san=127.0.0.1'],
      '--disable=traefik,metrics-server,servicelb,local-storage',
    ]);
    const deadline = Date.now() + 90_000;
    // The default account comes last, and pods cannot be created before it.
    while (!(await kubectl('get', 'serviceaccount', 'default').catch(() => ''))) {
      if (Date.now() > deadline) throw new Error('The cluster did not start');
      await delay(500);
    }
    await apply([
      ...READER,
      ...RESTARTER,
      ...cases.map(({ namespace }) => ({
        apiVersion: 'v1',
        kind: 'Namespace',
        metadata: { name: namespace },
      })),
      ...cases.flatMap(({ objects }) => objects),
    ]);
    const [{ stdout: port }, { stdout: certificate }, token, restarter] = await Promise.all([
      run('docker', ['port', name, '6443']),
      run('docker', ['exec', name, 'cat', '/var/lib/rancher/k3s/server/tls/server-ca.crt']),
      kubectl('create', 'token', 'reader', '--duration=2h'),
      kubectl('create', 'token', 'restarter', '--duration=2h'),
    ]);
    return {
      url: `https://${port.trim().split('\n')[0]!}`,
      credential: { type: 'bearer' as const, token: token.trim(), certificate },
      restarter: { type: 'bearer' as const, token: restarter.trim(), certificate },
      kubectl,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
