import type { LanguageModel } from '@platform/agent-runtime';
import { createDevopsAgent } from '@platform/agents/devops';
import { devopsCases, scoreDevops, startCluster } from '@platform/agents/evals/devops';
import type { DevopsReport } from '@platform/contracts';
import { schema, withContext } from '@platform/database';
import {
  checkConnection,
  createCluster,
  createClusterChanges,
  createSecretBox,
  loadConnections,
  parseNetworks,
  saveConnection,
  createReportSource,
} from '@platform/integrations';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startRuntime, type Runtime } from './harness.ts';

const TERRAFORM =
  'hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f';
const box = createSecretBox(randomBytes(32).toString('base64'));
const isInternal = parseNetworks('127.0.0.0/8');
let r: Runtime;
let cluster: Awaited<ReturnType<typeof startCluster>>;
beforeAll(async () => {
  [r, cluster] = await Promise.all([startRuntime(7), startCluster(devopsCases)]);
  await withContext(r.db, r.owner, (tx) =>
    saveConnection(tx, box, r.owner.workspaceId, 'kubernetes', cluster),
  );
}, 180_000);
afterAll(() => Promise.all([r.stop(), cluster.stop()]));

const agent = () => {
  const systems = {
    connections: (context: { workspaceId: string; userId: string }) =>
      withContext(r.db, context, (tx) => loadConnections(tx, box, context.workspaceId)),
    isInternal,
  };
  const devops = createDevopsAgent({
    cluster: createCluster(systems),
    changes: createClusterChanges(systems),
    earlierReport: createReportSource(r.db).devops,
  });
  // These tests look far more often than a person. The limit itself is tested in runtime.test.ts.
  for (const tool of devops.tools) tool.maxPerMinute = 1_000;
  return devops;
};
const model: LanguageModel = {
  generate(request) {
    const { problems } = JSON.parse((request.messages[0] as { content: string }).content) as {
      problems: { id: string }[];
    };
    const explained = problems.map(({ id }) => ({
      id,
      likelyCause: 'A test.',
      fix: ['Fix it.'],
      confirm: '',
    }));
    return Promise.resolve({
      text: '',
      object: { summary: 'Broken.', problems: explained, planAdvice: [], followUps: [] },
      toolCalls: [],
      finishReason: 'stop',
      inputTokens: 1,
      outputTokens: 1,
      costMicroUsd: 1,
    });
  },
};
const check = (connection: Parameters<typeof checkConnection>[0]['connection']) =>
  checkConnection({
    kind: 'kubernetes',
    workspaceId: 'w',
    connection,
    isInternal,
    signal: AbortSignal.timeout(10_000),
  });

it('plans the way to a new version and back, and both work in a real cluster', async () => {
  const worker = r.worker([agent()], model);
  const plan = async (image = '') => {
    const id = await r.start(agent(), { deployment: 'fine/api', image });
    const { run } = await r.waitFor(id, 'COMPLETED');
    return (run.output as DevopsReport).rollout!;
  };
  const carryOut = async (steps: { command: string | null }[]) => {
    for (const { command } of steps)
      if (command) await cluster.kubectl(...command.split(' ').slice(1));
  };
  const imageNow = () =>
    cluster.kubectl(
      'get',
      'deployment/api',
      '-n',
      'fine',
      '-o',
      'jsonpath={..containers[0].image}',
    );
  const first = await imageNow();
  expect((await plan()).checks).toContainEqual(expect.objectContaining({ state: 'blocked' }));

  // The same image under a name without its digest is another revision to Kubernetes.
  const image = first.replace(/@.*/, '');
  const deploy = await plan(image);
  expect(deploy.changes).toEqual([{ container: 'api', before: first, after: image }]);
  await carryOut(deploy.steps);
  expect(await imageNow()).toBe(image);

  const back = await plan();
  expect(back).toMatchObject({ kind: 'rollback', from: 2, to: 1, differs: [] });
  await carryOut(back.steps);
  expect(await imageNow()).toBe(first);
  await carryOut(back.undo);
  expect(await imageNow()).toBe(image);
  await worker.stop();
});

it('finds what is broken in a real cluster, and nothing where nothing is', async () => {
  const worker = r.worker([agent()], model);
  const examine = () =>
    Promise.all(
      devopsCases.map(async (test) => {
        const id = await r.start(agent(), { namespace: test.namespace });
        const { run } = await r.waitFor(id, 'COMPLETED');
        return { [test.name]: scoreDevops(test, run.output as DevopsReport) };
      }),
    );
  // Things take a while to break: a container has to stop more than once, a probe to fail for long.
  const expected = devopsCases.map(({ name }) => ({ [name]: [] }));
  await expect.poll(examine, { timeout: 100_000, interval: 5_000 }).toEqual(expected);

  // Nothing was repaired in this cluster, so a check must find it all still there.
  const broken = devopsCases.find(({ name }) => name.includes('readiness'))!;
  const start = async (input: object) => {
    const id = await r.start(agent(), input);
    const { run } = await r.waitFor(id, 'COMPLETED');
    return { id, report: run.output as DevopsReport };
  };
  const first = await start({ namespace: broken.namespace });
  const { report } = await start({ earlierRun: first.id });
  expect(report.cluster!.namespace).toBe(broken.namespace);
  expect(report.since).toMatchObject({ executionId: first.id, gone: [], added: [] });
  expect(report.since!.still).toHaveLength(first.report.cluster!.problems.length);
  await worker.stop();
});

it('signs in as someone who can read, and nothing more', async () => {
  await check(cluster);
  const { url, credential } = cluster;
  await expect(check({ url, credential: { ...credential, token: 'wrong' } })).rejects.toMatchObject(
    {
      code: 'SIGN_IN_REJECTED',
    },
  );
  // Without its certificate the cluster could be anyone.
  await expect(
    check({ url, credential: { type: 'bearer', token: credential.token } }),
  ).rejects.toMatchObject({ code: 'CERTIFICATE_REJECTED' });
  const as = '--as=system:serviceaccount:default:reader';
  await expect(cluster.kubectl('auth', 'can-i', 'get', 'secrets', '-A', as)).rejects.toThrow();
  await expect(cluster.kubectl('auth', 'can-i', 'delete', 'pods', '-A', as)).rejects.toThrow();
});

it('reviews a plan that the real Terraform wrote, and stores no value of it', async () => {
  const configuration = `
    variable "password" { sensitive = true }
    variable "version_wanted" {}
    resource "terraform_data" "kept" { input = var.password }
    resource "terraform_data" "remade" { triggers_replace = var.version_wanted }
    resource "terraform_data" "gone" { count = var.version_wanted == "1" ? 1 : 0 }`;
  const vars = (password: string, version: string) =>
    `-input=false -var password=${password} -var version_wanted=${version}`;
  const script = [
    'mkdir /work && cd /work && cat > main.tf',
    'terraform init >&2',
    `terraform apply -auto-approve ${vars('hunter2-old', '1')} >&2`,
    `terraform plan -out=plan.out ${vars('hunter2-new', '2')} >&2`,
    'terraform show -json plan.out',
  ].join(' && ');
  const plan = execFileSync(
    'docker',
    ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'sh', TERRAFORM, '-c', script],
    { input: configuration, stdio: ['pipe', 'pipe', 'ignore'] },
  ).toString();
  expect(plan).toContain('hunter2-new');

  const worker = r.worker([agent()], model);
  const started = agent().input.parse({ plan, namespace: 'fine' }) as object;
  const { run } = await r.waitFor(await r.start(agent(), started), 'COMPLETED');
  const report = run.output as DevopsReport;
  expect(JSON.stringify(run)).not.toContain('hunter2');
  expect(report.plan!.counts).toEqual({ create: 0, update: 1, delete: 1, replace: 1, forget: 0 });
  expect(
    report.plan!.changes.map(({ address, action, changed }) => [address, action, changed]),
  ).toEqual([
    ['terraform_data.gone[0]', 'delete', []],
    ['terraform_data.remade', 'replace', []],
    ['terraform_data.kept', 'update', ['input', 'output']],
  ]);
  await worker.stop();
});

it('restarts a workload in a real cluster, only after approval and only as it was checked', async () => {
  const connect = (credential: typeof cluster.restarter) =>
    withContext(r.db, r.owner, (tx) =>
      saveConnection(tx, box, r.owner.workspaceId, 'kubernetes_changes', {
        url: cluster.url,
        credential,
      }),
    );
  const pods = async () =>
    (await cluster.kubectl('get', 'pods', '-n', 'fine', '-l', 'app=api', '-o', 'name')).trim();
  const ask = () => r.start(agent(), agent().input.parse({ restart: 'deployment/fine/api' }));
  const resultOf = async (id: string) =>
    ((await r.waitFor(id, 'COMPLETED')).run.output as DevopsReport).restart!;
  const worker = r.worker([agent()], model);
  // The mode that every workspace starts with changes nothing, whoever asks.
  await connect(cluster.restarter);
  expect(await resultOf(await ask())).toMatchObject({
    outcome: 'not_done',
    text: expect.stringContaining('leaves them to a person') as string,
  });
  await withContext(r.db, r.owner, (tx) =>
    tx.insert(schema.agentSettings).values({
      workspaceId: r.owner.workspaceId,
      agentId: 'devops',
      version: 1,
      enabled: true,
      mode: 'CONTROLLED',
      changedBy: r.owner.userId,
    }),
  );

  // Rejected.
  const rejected = await ask();
  const { approvals } = await r.waitFor(rejected, 'WAITING_FOR_APPROVAL');
  expect(approvals[0]).toMatchObject({
    tool: 'cluster.restart',
    target: 'Deployment fine/api',
    risk: 'high',
  });
  await r.decide(approvals[0]!.id, 'reject');
  expect(await resultOf(rejected)).toMatchObject({ outcome: 'not_done' });

  // Changed by somebody after it was checked.
  const stale = await ask();
  const waiting = await r.waitFor(stale, 'WAITING_FOR_APPROVAL');
  await cluster.kubectl('scale', 'deployment/api', '-n', 'fine', '--replicas=2');
  await r.decide(waiting.approvals[0]!.id, 'approve');
  expect(await resultOf(stale)).toMatchObject({
    outcome: 'not_done',
    text: expect.stringContaining('changed after it was checked') as string,
  });
  await cluster.kubectl('scale', 'deployment/api', '-n', 'fine', '--replicas=1');
  await cluster.kubectl('rollout', 'status', 'deployment/api', '-n', 'fine');

  // The key for reading must not do for changing.
  await connect(cluster.credential);
  const same = await r.waitFor(await ask(), 'FAILED');
  expect(same.run.error).toMatchObject({ code: 'SAME_CREDENTIAL' });
  await connect(cluster.restarter);

  // Approved. The pod that is left over from scaling has to be gone first.
  await expect.poll(pods, { timeout: 15_000 }).toMatch(/^\S+$/);
  const first = await pods();
  const id = await ask();
  const request = await r.waitFor(id, 'WAITING_FOR_APPROVAL');
  expect(await pods()).toBe(first);
  await r.decide(request.approvals[0]!.id, 'approve');
  expect(await resultOf(id)).toMatchObject({
    outcome: 'finished',
    problems: { gone: [], still: [], added: [] },
  });
  await expect.poll(pods, { timeout: 10_000 }).not.toContain(first);
  await worker.stop();

  const can = (...what: string[]) =>
    cluster.kubectl('auth', 'can-i', ...what, '--as=system:serviceaccount:default:restarter');
  await expect(can('delete', 'pods', '-n', 'fine')).rejects.toThrow();
  await expect(can('get', 'secrets', '-n', 'fine')).rejects.toThrow();
  await expect(can('delete', 'deployments', '-n', 'fine')).rejects.toThrow();
}, 90_000);
