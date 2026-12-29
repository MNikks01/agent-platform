import { ToolError } from '@platform/agent-runtime';
import type { DevopsReport } from '@platform/contracts';
import { expect, it } from 'vitest';
import { drive } from '../../evals/shared/drive.ts';
import { createDevopsAgent } from './devops.ts';
import { progress, restartTools, type ClusterChanges } from './restart.ts';

const NAMED = { kind: 'deployment', namespace: 'shop', name: 'web' } as const;
const web = (more: { spec?: object; status?: object; metadata?: object } = {}) => ({
  metadata: { uid: 'u1', resourceVersion: '7', generation: 3, ...more.metadata },
  spec: { replicas: 2, template: {}, ...more.spec },
  status: {
    observedGeneration: 3,
    replicas: 2,
    updatedReplicas: 2,
    availableReplicas: 2,
    ...more.status,
  },
});
type Web = ReturnType<typeof web>;

/** A cluster with one workload, which does what Kubernetes does with a patch. */
function clusterWith(workload: Web, answer: { errors?: Error[]; isConnected?: boolean } = {}) {
  const { errors = [], isConnected = true } = answer;
  const patches: object[] = [];
  const changes: ClusterChanges = {
    connected: () => Promise.resolve(isConnected),
    read: () => Promise.resolve(workload),
    annotatePods({ annotations }) {
      const error = errors.shift();
      if (error) return Promise.reject(error);
      patches.push(annotations);
      workload.spec = { ...workload.spec, template: { metadata: { annotations } } };
      return Promise.resolve();
    },
  };
  const agent = createDevopsAgent({
    changes,
    cluster: {
      connected: () => Promise.resolve(true),
      list: () => Promise.resolve({ items: [], complete: true }),
      log: () => Promise.resolve(''),
    },
  });
  const run = async () => {
    const { output } = await drive(
      agent,
      { restart: 'deployment/shop/web' },
      { generate: () => Promise.reject(new Error('A restart asks no model')) },
    );
    return output as DevopsReport;
  };
  return { run, patches, tools: restartTools(changes) };
}
const context = {
  workspaceId: 'w',
  userId: 'u',
  idempotencyKey: 'call-1',
  signal: new AbortController().signal,
};
const checked = { ...NAMED, uid: 'u1', generation: 3 };

it('restarts, follows it to the end, and says so without a model', async () => {
  const { run, patches } = clusterWith(web());
  const report = await run();
  expect(patches).toHaveLength(1);
  expect(report.restart).toMatchObject({
    resource: 'Deployment shop/web',
    outcome: 'finished',
    text: 'All 2 pods are new and working.',
  });
  expect(report.summary).toContain('Deployment shop/web was restarted.');
});

it.each([
  ['is paused', web({ spec: { paused: true } }), 'paused'],
  ['has no pods', web({ spec: { replicas: 0 } }), 'no pods'],
  ['is being deleted', web({ metadata: { deletionTimestamp: 'now' } }), 'deleted'],
  ['waits for deletes', web({ spec: { updateStrategy: { type: 'OnDelete' } } }), 'deletes them'],
])('asks nobody and changes nothing if it %s', async (_, workload, why) => {
  const { run, patches } = clusterWith(workload);
  const { restart } = await run();
  expect(patches).toEqual([]);
  expect(restart).toMatchObject({ outcome: 'not_done', at: null, problems: null });
  expect(restart!.text).toContain(why);
});

it('changes nothing if the workload is not the one that was approved', async () => {
  for (const metadata of [{ uid: 'u2' }, { generation: 4 }]) {
    const { tools, patches } = clusterWith(web({ metadata }));
    await expect(tools.restart.execute(checked, context)).rejects.toMatchObject({
      code: 'WORKLOAD_CHANGED',
    });
    expect(patches).toEqual([]);
  }
});

it('tries again only when Kubernetes says that it did nothing', async () => {
  const conflict = () => new ToolError('CONFLICT', 'changed');
  const busy = clusterWith(web(), { errors: [conflict(), conflict()] });
  await busy.tools.restart.execute(checked, context);
  expect(busy.patches).toHaveLength(1);

  const cut = clusterWith(web(), { errors: [new Error('connection lost')] });
  await expect(cut.tools.restart.execute(checked, context)).rejects.toThrow('connection lost');
  expect(cut.patches).toEqual([]);
});

it('recognises its own restart afterwards, and nobody else’s', async () => {
  const { tools } = clusterWith(web());
  expect(await tools.restart.findOutcome!(checked, context)).toBeUndefined();
  const output = await tools.restart.execute(checked, context);
  expect(await tools.restart.findOutcome!(checked, context)).toEqual({ output });
  const other = { ...context, idempotencyKey: 'call-2' };
  expect(await tools.restart.findOutcome!(checked, other)).toBeUndefined();
});

it('needs a connection for restarts, and a request of its own', async () => {
  const { run } = clusterWith(web(), { isConnected: false });
  await expect(run()).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
  const { input } = createDevopsAgent();
  const restart = 'deployment/shop/web';
  expect(input.safeParse({ restart }).success).toBe(true);
  expect(input.safeParse({ restart, deployment: 'shop/web' }).success).toBe(false);
  for (const wrong of ['shop/web', 'pod/shop/web', 'deployment/shop/../web', 'deployment/a/b/c']) {
    expect(input.safeParse({ restart: wrong }).success, wrong).toBe(false);
  }
});

it('knows when each kind of workload is done', () => {
  const at = (status: object) => web({ status: { observedGeneration: 3, ...status } });
  expect(progress('deployment', at({ replicas: 3 })).isFinished).toBe(false);
  expect(progress('deployment', web({ metadata: { generation: 4 } })).isFinished).toBe(false);
  expect(progress('statefulset', at({ readyReplicas: 1 })).isFinished).toBe(false);
  expect(progress('statefulset', at({ readyReplicas: 2 })).isFinished).toBe(true);
  const machines = { desiredNumberScheduled: 5, updatedNumberScheduled: 5 };
  expect(progress('daemonset', at({ ...machines, numberAvailable: 4 })).isFinished).toBe(false);
  expect(progress('daemonset', at({ ...machines, numberAvailable: 5 })).isFinished).toBe(true);
  const conditions = [{ type: 'Progressing', reason: 'ProgressDeadlineExceeded' }];
  expect(progress('deployment', at({ conditions })).gaveUp).toBe(true);
});
