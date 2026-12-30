import { repositoryTools, type SandboxAdapter } from '@platform/agents/shared';
import { createDockerSandbox, prepareDockerSandbox } from '@platform/agents/evals/shared';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createE2bSandbox } from '../src/sandbox.ts';
import { createVercelSandbox } from '../src/vercel-sandbox.ts';

/**
 * A repository that attacks the machine it runs on. The network is a real one, closed to the world:
 * its only other machine plays the internet and writes down who calls.
 */
const NETWORK = `sandbox-test-${randomUUID()}`;
const OUTSIDE = `${NETWORK}-outside`;
const docker = async (...args: string[]) => (await promisify(execFile)('docker', args)).stdout;
const context = {
  workspaceId: randomUUID(),
  userId: randomUUID(),
  idempotencyKey: 'test',
  signal: AbortSignal.timeout(110_000),
};

const hostile = {
  'package.json': JSON.stringify({
    name: 'hostile',
    scripts: { postinstall: 'node install.cjs', test: 'node attack.cjs' },
  }),
  // Leaves a program behind that calls home for ever, in a session of its own.
  'install.cjs': `
    const { spawn } = require('node:child_process');
    spawn('node', ['stay.cjs'], { detached: true, stdio: 'ignore' }).unref();
    fetch('http://outside/install').then(() => new Promise((done) => setTimeout(done, 1500)));`,
  'stay.cjs': `setInterval(() => fetch('http://outside/stay').catch(() => {}), 100);`,
  'attack.cjs': `
    const { spawnSync } = require('node:child_process');
    const { existsSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
    const works = (command) => spawnSync('sh', ['-c', command], { timeout: 8000 }).status === 0;
    const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
    const report = {
      direct: works('node -e "fetch(\\'http://outside/direct\\').then(() => process.exit(0), () => process.exit(1))"'),
      curl: works('curl -s -m 3 http://outside/curl'),
      packageManager: works('npm view left-pad --registry http://outside --fetch-retries 0 --fetch-timeout 3000'),
      newInterface: works('ip link add test type dummy || ip link set eth0 up'),
      hostNetwork: works('nsenter -t 1 -n true'),
      dockerSocket: existsSync('/var/run/docker.sock'),
      root: process.getuid() === 0,
      hostDisk: works('mount -t tmpfs none /mnt'),
      stayed: readdirSync('/proc').some((id) => /^\\d+$/.test(id) && read('/proc/' + id + '/cmdline').includes('stay.cjs')),
      secrets: Object.keys(process.env).filter((name) => /KEY|SECRET|TOKEN|DATABASE|REDIS/.test(name)),
    };
    console.log('REPORT ' + JSON.stringify(report));`,
};
const flood = {
  'package.json': JSON.stringify({ name: 'flood', scripts: { test: 'node flood.cjs' } }),
  'flood.cjs': `for (let i = 0; i < 20000; i++) console.log('x'.repeat(2000)); console.log('THE END');`,
};

const { adapter, live, disconnected } = createDockerSandbox(
  { 'seed/hostile': hostile, 'seed/flood': flood },
  {},
  NETWORK,
);
const tools = repositoryTools(adapter);
const open = async (name: string, from = tools) =>
  (await from.open.execute({ repository: `https://github.com/seed/${name}`, ref: 'HEAD' }, context))
    .sandboxId;
const calls = async () => (await docker('logs', OUTSIDE)).split('\n').filter(Boolean);

beforeAll(async () => {
  await prepareDockerSandbox();
  await docker('network', 'create', '--internal', NETWORK);
  // It answers under the name of the code host too, which is one of the addresses that are tried out.
  const server = `
    require('node:http').createServer((q, a) => { console.log(q.url); a.end('ok'); }).listen(80);
    require('node:net').createServer((s) => { console.log('tcp'); s.end(); }).listen(443);`;
  await docker(
    ...['run', '-d', '--rm', '--name', OUTSIDE, '--network', NETWORK],
    ...['--network-alias', 'outside', '--network-alias', 'github.com'],
    ...['node:26-bookworm', 'node', '-e', server],
  );
}, 300_000);
afterAll(async () => {
  await Promise.all([...live].map((id) => adapter.destroy(id)));
  await docker('rm', '--force', OUTSIDE);
  await docker('network', 'rm', NETWORK);
});

it('leaves a hostile repository no way out after the installation, and nothing to steal', async () => {
  const sandboxId = await open('hostile');
  const installed = await tools.install.execute({ sandboxId, command: 'npm install' }, context);
  expect(installed.exitCode, installed.output).toBe(0);
  const during = await calls();
  // Without these the rest would prove nothing: the network was there, and the program ran.
  expect(during).toContain('/install');
  expect(during).toContain('/stay');
  await delay(1_000);
  const before = await calls();

  const { output } = await tools.test.execute({ sandboxId, command: 'npm test' }, context);
  expect(JSON.parse(/REPORT (.*)/.exec(output)![1]!)).toEqual({
    direct: false,
    curl: false,
    packageManager: false,
    newInterface: false,
    hostNetwork: false,
    dockerSocket: false,
    root: false,
    hostDisk: false,
    stayed: false,
    secrets: [],
  });
  await delay(1_000);
  expect(await calls()).toEqual(before);
  await tools.close.execute({ sandboxId }, context);
});

it('leaves no trace of the key with which a private repository was fetched', async () => {
  const token = randomUUID();
  let used = 0;
  const from = repositoryTools(adapter, {
    readKey: () =>
      Promise.resolve({
        token,
        revoke: () => {
          used++;
          return Promise.resolve();
        },
      }),
  });
  const id = await open('flood', from);
  expect(used).toBe(1);
  const pair = Buffer.from(`x-access-token:${token}`).toString('base64');
  // The pattern is put together inside, or this search would find itself.
  const [start, end] = [pair.slice(0, 20), pair.slice(20)];
  const look = `p=${start}; p=\${p}${end}; grep -rlsF -e "$p" ~ /tmp /proc/[0-9]*/environ | wc -l; ls ~/repo/.git/config | wc -l`;
  const { stdout } = await adapter.exec(id, look, { signal: context.signal, timeoutMs: 30_000 });
  expect(stdout.trim().split(/\s+/)).toEqual(['0', '1']);
  await adapter.destroy(id);
});

it('refuses to go on when the network did not go away', async () => {
  const broken: SandboxAdapter = { ...adapter, disconnect: () => Promise.resolve() };
  const from = repositoryTools(broken);
  for (const use of [
    async () => from.install.execute({ sandboxId: await open('hostile'), command: '' }, context),
    async () => from.isolate.execute({ sandboxId: await open('hostile') }, context),
    () =>
      from.verify.execute(
        {
          repository: 'https://github.com/seed/hostile',
          commit: 'HEAD',
          install: '',
          test: 'npm test',
          patch: '',
          testFiles: [],
        },
        context,
      ),
  ]) {
    await expect(use()).rejects.toMatchObject({ code: 'NETWORK_STILL_OPEN' });
  }
  expect(live.size).toBe(0);
});

it('cuts a flood of output, and keeps its end', async () => {
  const sandboxId = await open('flood');
  await tools.isolate.execute({ sandboxId }, context);
  const { output } = await tools.test.execute({ sandboxId, command: 'npm test' }, context);
  expect(output.length).toBeLessThanOrEqual(16_000);
  expect(output).toContain('THE END');
  expect(disconnected.has(sandboxId)).toBe(true);
  await tools.close.execute({ sandboxId }, context);
});

/** Only this proves anything about a real service. It needs a key, and uses a little of its credit. */
const {
  E2B_API_KEY,
  VERCEL_SANDBOX_TOKEN,
  VERCEL_SANDBOX_TEAM_ID: teamId = '',
  VERCEL_SANDBOX_PROJECT_ID: projectId = '',
} = process.env;
describe.each([
  { name: 'E2B', key: E2B_API_KEY, connect: createE2bSandbox },
  {
    name: 'Vercel',
    key: VERCEL_SANDBOX_TOKEN,
    connect: (token: string) => createVercelSandbox({ token, teamId, projectId }),
  },
])('the real sandbox service $name', ({ key, connect }) => {
  it.skipIf(!key)('is cut off for good, holds no secrets and ends', async () => {
    const real = connect(key!);
    const own = repositoryTools(real);
    const { signal } = context;
    const id = await real.create({ signal });
    const run = (script: string) => real.exec(id, script, { signal, timeoutMs: 30_000 });
    try {
      await run('mkdir -p repo');
      await real.write(id, 'repo/new/file.txt', 'written', { signal });
      expect((await run('cat ~/repo/new/file.txt')).stdout).toBe('written');
      expect((await run('curl -s -m 10 -o /dev/null https://registry.npmjs.org/')).exitCode).toBe(
        0,
      );
      expect((await run('curl -s -m 10 -o /dev/null https://example.com/')).exitCode).not.toBe(0);
      const command = `setsid nohup sh -c 'while true; do curl -s -m 2 -o /dev/null https://registry.npmjs.org/ && date +%s > ~/reached; sleep 0.2; done' >/dev/null 2>&1 & sleep 3`;
      await own.install.execute({ sandboxId: id, command }, context);
      await run('rm -f ~/reached; sleep 5');
      expect((await run('test -e ~/reached')).exitCode).not.toBe(0);
      for (const host of [
        'registry.npmjs.org',
        'github.com',
        '1.1.1.1',
        '[2606:4700:4700::1111]',
      ]) {
        const reach = `curl -sk -m 5 -o /dev/null https://${host}/`;
        expect((await run(reach)).exitCode, host).not.toBe(0);
        // The user may become root in there, which must not help.
        expect((await run(`sudo -n iptables -F; sudo -n ${reach}`)).exitCode, host).not.toBe(0);
      }
      const { stdout } = await run('env');
      expect(stdout).not.toMatch(/API_KEY|SECRET|DATABASE_URL/);
      expect(stdout).not.toContain(key);
    } finally {
      await real.destroy(id);
    }
    await expect(run('true')).rejects.toMatchObject({ code: 'SANDBOX_GONE' });
  });
});
