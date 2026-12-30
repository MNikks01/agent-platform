import type { Message } from '@platform/agent-runtime';
import { describe, expect, it } from 'vitest';
import { drive } from '../../evals/shared/drive.ts';
import { trimConversation } from '../shared/conversation.ts';
import { quote, repositoryTools } from '../shared/repository.ts';
import { isTestFile } from '../shared/secrets.ts';
import { createEngineeringAgent, detectCommands } from './engineering.ts';

describe('commands', () => {
  const withTests = JSON.stringify({ scripts: { test: 'vitest' } });
  it.each([
    [
      ['package.json', 'pnpm-lock.yaml'],
      'npx --yes pnpm install --frozen-lockfile',
      'npx --yes --offline pnpm test',
    ],
    [
      ['package.json', 'yarn.lock'],
      'npx --yes yarn install --frozen-lockfile',
      'npx --yes --offline yarn test',
    ],
    [['package.json', 'package-lock.json'], 'npm ci', 'npm test'],
    [['package.json'], 'npm install', 'npm test'],
  ])('installs %j with %s, and tests with %s', (files, install, test) => {
    expect(detectCommands(files, withTests)).toEqual({ install, test });
  });
  it('does not invent a test command', () => {
    expect(detectCommands(['package.json'], '{}').test).toBeUndefined();
    expect(detectCommands(['package.json'], 'not json').test).toBeUndefined();
    expect(detectCommands(['main.go'], '').test).toBeUndefined();
    expect(detectCommands(['pyproject.toml'], '').test).toContain('pytest');
  });
  it('quotes text so the shell reads it as one word', () => {
    expect(quote(`a'; rm x; $(id) \`id\``)).toBe(`'a'\\''; rm x; $(id) \`id\`'`);
  });
});

it('tells tests from code', () => {
  const tests = ['test/a.js', 'src/__tests__/a.ts', 'a.spec.ts', 'pkg/test_a.py', 'a_test.go'];
  expect(tests.filter(isTestFile)).toEqual(tests);
  expect(['src/contest.js', 'src/latest.ts', 'testing.md'].filter(isTestFile)).toEqual([]);
});

it('refuses paths outside the repository and other hosts', () => {
  const nothing = () => Promise.reject(new Error('unused'));
  const { read, open } = repositoryTools({
    create: nothing,
    disconnect: nothing,
    exec: nothing,
    write: nothing,
    destroy: nothing,
  });
  const allowed = (path: string) => read.input.safeParse({ sandboxId: 's', path }).success;
  expect(['src/a.ts', '-rf', 'a..b', '.github/x.yml'].every(allowed)).toBe(true);
  expect(['/etc/passwd', '../x', 'a/../../x', '.git/config', 'a/.GIT/x', ''].some(allowed)).toBe(
    false,
  );
  const opens = (repository: string) => open.input.safeParse({ repository, ref: 'x' }).success;
  expect(opens('https://github.com/a/b')).toBe(true);
  for (const bad of [
    'http://github.com/a/b',
    'https://github.com.evil.test/a/b',
    'https://user@github.com/a/b',
    "https://github.com/a/b';id;'",
    'file:///etc',
  ]) {
    expect(opens(bad), bad).toBe(false);
  }
});

it('uses a key for a private repository only to fetch it, and ends it before anything else', async () => {
  const steps: string[] = [];
  const secret = Buffer.from('x-access-token:short-lived').toString('base64');
  const sandbox = {
    create: () => Promise.resolve('box'),
    disconnect: () => Promise.resolve(),
    exec: (_: string, script: string) => {
      steps.push(script.includes(secret) ? 'with key' : 'without key');
      const isBroken = script.includes('broken');
      return Promise.resolve({ exitCode: isBroken ? 1 : 0, stdout: 'abc' });
    },
    write: () => Promise.resolve(),
    destroy: () => Promise.resolve(),
  };
  const { open, compare } = repositoryTools(sandbox, {
    readKey: () =>
      Promise.resolve({
        token: 'short-lived',
        revoke: () => {
          steps.push('ended');
          return Promise.resolve();
        },
      }),
  });
  const context = {
    workspaceId: 'w',
    userId: 'u',
    idempotencyKey: 'i',
    signal: AbortSignal.timeout(5_000),
  };
  const repository = 'https://github.com/a/b';
  await open.execute({ repository, ref: 'HEAD' }, context);
  expect(steps).toEqual(['with key', 'ended', 'without key', 'without key']);

  steps.length = 0;
  await compare.execute({ sandboxId: 'box', repository, commit: 'abc', base: 'main' }, context);
  expect(steps).toEqual(['with key', 'with key', 'ended']);

  steps.length = 0;
  await expect(open.execute({ repository, ref: 'broken' }, context)).rejects.toThrow();
  expect(steps).toEqual(['with key', 'ended']);
});

it('drops the oldest tool results when a conversation grows too long', () => {
  const result = (toolCallId: string): Message => ({
    role: 'tool',
    toolCallId,
    toolName: 'read',
    output: 'x'.repeat(1_000),
  });
  const messages: Message[] = [
    { role: 'user', content: 'task' },
    result('a'),
    result('b'),
    result('c'),
  ];
  const trimmed = trimConversation(messages, 2_500);
  expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(2_500);
  expect(trimmed[0]).toEqual(messages[0]);
  expect(trimmed[3]).toEqual(messages[3]);
  expect(trimConversation(messages, 10_000)).toEqual(messages);
});

it.each([
  ['NO_TEST_COMMAND', {}],
  ['INSTALL_FAILED', { installCommand: 'false', testCommand: 'true' }],
])('removes its sandbox when it gives up: %s', async (code, commands) => {
  const open = new Set<string>();
  const sandbox = {
    create: () => Promise.resolve([...open.add('box')][0]!),
    disconnect: () => Promise.resolve(),
    exec: (_: string, script: string) =>
      Promise.resolve({ exitCode: script.includes('{ false') ? 1 : 0, stdout: '' }),
    write: () => Promise.resolve(),
    destroy: (id: string) => Promise.resolve(void open.delete(id)),
  };
  const model = { generate: () => Promise.reject(new Error('not asked')) };
  const input = {
    repository: 'https://github.com/owner/name',
    task: 'Fix the bug in it',
    ...commands,
  };
  await expect(drive(createEngineeringAgent({ sandbox }), input, model)).rejects.toMatchObject({
    code,
  });
  expect(open.size).toBe(0);
});
