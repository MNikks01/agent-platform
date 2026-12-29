import { describe, expect, it } from 'vitest';
import { drive } from '../../evals/shared/drive.ts';
import type { DevopsReport } from '@platform/contracts';
import { createDevopsAgent } from './devops.ts';

const container = (image: string, more: object = {}) => ({
  name: 'web',
  image,
  readinessProbe: { httpGet: {} },
  ...more,
});
const revision = (number: number) => ({ 'deployment.kubernetes.io/revision': String(number) });
const deployment = (containers: object[], spec: object = {}, labels: object = {}) => ({
  metadata: { name: 'web', namespace: 'shop', labels, annotations: revision(5) },
  spec: { replicas: 3, template: { spec: { containers } }, ...spec },
  status: { availableReplicas: 3 },
});
const replicaset = (number: number, containers: object[], owner = 'web') => ({
  metadata: {
    name: `web-${number}`,
    namespace: 'shop',
    annotations: revision(number),
    ownerReferences: [{ kind: 'Deployment', name: owner, controller: true }],
  },
  spec: { template: { spec: { containers } } },
});

async function plan(objects: Record<string, unknown[]>, input: object = {}) {
  const cluster = {
    connected: () => Promise.resolve(true),
    list: (kind: string) => Promise.resolve({ items: objects[kind] ?? [], complete: true }),
    log: () => Promise.resolve(''),
  };
  const model = { generate: () => Promise.reject(new Error('No model is needed')) };
  const { output } = await drive(
    createDevopsAgent({ cluster }),
    { deployment: 'shop/web', ...input },
    model,
  );
  const { rollout, summary } = output as DevopsReport;
  return { rollout: rollout!, summary, all: JSON.stringify(output) };
}
const textOf = (checks: { state: string; text: string }[], state: string) =>
  checks.flatMap((check) => (check.state === state ? check.text : [])).join('\n');

describe('going back', () => {
  const now = container('shop/web:1.5', { env: [{ name: 'KEY', value: 'hunter2' }] });
  const objects = {
    deployments: [deployment([now])],
    replicasets: [
      replicaset(3, [container('shop/web:1.3')]),
      replicaset(5, [now]),
      replicaset(4, [container('shop/web:1.4')]),
      replicaset(9, [container('other:1')], 'other'),
    ],
  };

  it('leads to the revision before, with the way back, and tells no values', async () => {
    const { rollout, summary, all } = await plan(objects);
    expect(rollout).toMatchObject({
      kind: 'rollback',
      from: 5,
      to: 4,
      changes: [{ container: 'web', before: 'shop/web:1.5', after: 'shop/web:1.4' }],
      differs: ['env of container web'],
    });
    expect(rollout.steps.map(({ command }) => command)).toEqual([
      'kubectl rollout undo deployment/web -n shop --to-revision=4 --dry-run=server',
      'kubectl rollout undo deployment/web -n shop --to-revision=4',
      'kubectl rollout status deployment/web -n shop --timeout=10m',
      null,
    ]);
    expect(rollout.undo[0]!.command).toBe(
      'kubectl rollout undo deployment/web -n shop --to-revision=5',
    );
    expect(textOf(rollout.checks, 'unknown')).toContain('whether revision 4 worked');
    expect(textOf(rollout.checks, 'unknown')).toContain('database');
    expect(summary).toContain('Going back to revision 4 is planned');
    expect(all).not.toContain('hunter2');
  });

  it('is not planned when there is nothing to go back to', async () => {
    const { rollout, summary } = await plan({ ...objects, replicasets: [replicaset(5, [now])] });
    expect(textOf(rollout.checks, 'blocked')).toContain('no earlier revision');
    expect(rollout.steps).toEqual([]);
    expect(summary).toContain('not possible yet');
  });

  it('fails for a deployment that is not there', async () => {
    await expect(plan(objects, { deployment: 'shop/wbe' })).rejects.toThrow('shop/wbe');
  });
});

describe('a new version', () => {
  const image = 'shop/web:1.6';
  const one = (spec: object = {}, labels: object = {}, more: object = {}) => ({
    deployments: [deployment([container('shop/web:1.5', more)], spec, labels)],
    replicasets: [replicaset(5, [container('shop/web:1.5')])],
  });

  it('is set in the right container, and can be undone', async () => {
    const sidecar = { name: 'proxy', image: 'proxy:2' };
    const objects = one();
    objects.deployments = [deployment([sidecar, container('shop/web:1.5')])];
    const { rollout } = await plan(objects, { image });
    expect(rollout.steps[1]!.command).toBe(
      'kubectl set image deployment/web -n shop web=shop/web:1.6',
    );
    expect(rollout.undo[0]!.command).toContain('--to-revision=5');
    expect(textOf(rollout.checks, 'warning')).toContain('no readiness probe in proxy');
    const unclear = await plan(objects, { image: 'elsewhere/web:1.6' });
    expect(textOf(unclear.rollout.checks, 'blocked')).toContain('proxy, web');
  });

  it.each([
    ['one pod', one({ replicas: 1 }), image, 'only one pod'],
    ['all at once', one({ strategy: { type: 'Recreate' } }), image, 'All pods stop'],
    ['no probe', one({}, {}, { readinessProbe: null }), image, 'cannot tell whether'],
    ['Helm', one({}, { 'app.kubernetes.io/managed-by': 'Helm' }), image, 'Helm manages'],
    ['no version', one(), 'shop/web', 'no fixed version'],
    ['latest', one(), 'shop/web:latest', 'no fixed version'],
    ['another registry', one(), 'evil.example.com:5000/web:1.6', 'another place'],
  ])('warns: %s', async (_, objects, wanted, text) => {
    const { rollout } = await plan(objects, { image: wanted });
    expect(textOf(rollout.checks, 'warning')).toContain(text);
    expect(rollout.steps).toHaveLength(4);
  });

  it('is blocked when it would change nothing, or the deployment is paused', async () => {
    const same = await plan(one(), { image: 'shop/web:1.5' });
    expect(textOf(same.rollout.checks, 'blocked')).toContain('already set');
    const paused = await plan(one({ paused: true }), { image });
    expect(textOf(paused.rollout.checks, 'blocked')).toContain('paused');
  });

  it.each(['web:1; rm -rf /', '$(id)', 'web:1 --all', '-v'])(
    'refuses %s as an image',
    async (bad) => {
      await expect(plan(one(), { image: bad })).rejects.toThrow();
    },
  );
});
