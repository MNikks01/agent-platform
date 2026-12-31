import {
  ToolError,
  type LanguageModel,
  type ModelRequest,
  type ModelResponse,
} from '@platform/agent-runtime';
import { createAgents } from '@platform/agents';
import {
  createEngineeringAgent,
  type Advisories,
  type RepositoryChanges,
} from '@platform/agents/software-engineering';
import { createDockerSandbox, drive, prepareDockerSandbox } from '@platform/agents/evals/shared';
import {
  engineeringCases,
  scoreEngineering,
  seedRepositories,
} from '@platform/agents/evals/software-engineering';
import type { CodeReview, EngineeringReport } from '@platform/contracts';
import { schema, withContext } from '@platform/database';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startRuntime, type Runtime } from './harness.ts';

type Call = [name: string, input: object];
/** One list of tool calls for each time the model is asked. The review gets no concerns. */
function scripted(turns: Call[][]) {
  const requests: ModelRequest[] = [];
  const model: LanguageModel = {
    generate(request) {
      const { model, system, messages, maxOutputTokens } = request;
      requests.push(structuredClone({ model, system, messages, maxOutputTokens }));
      const calls = request.schema ? [] : (turns.shift() ?? []);
      const response: ModelResponse = {
        text: '',
        object: request.schema ? { concerns: ['Check negative totals.'] } : undefined,
        toolCalls: calls.map(([name, input], i) => ({
          id: `${requests.length}-${i}`,
          name,
          input,
        })),
        finishReason: 'stop',
        inputTokens: 100,
        outputTokens: 10,
        costMicroUsd: 1,
      };
      return Promise.resolve(response);
    },
  };
  return { model, requests };
}

const [pager, , , sum] = engineeringCases;
const fix: Call = ['edit', { path: 'src/pager.js', find: 'Math.floor', replace: 'Math.ceil' }];
const addTest: Call = [
  'edit',
  {
    path: 'test/pager.test.js',
    find: "test('cuts a page'",
    replace:
      "test('counts a part page', () => assert.equal(pageCount(21, 10), 3));\ntest('cuts a page'",
  },
];
const finish: Call = ['finish', { summary: 'Rounded up.' }];
const inputFor = (test: (typeof engineeringCases)[number]) => ({
  repository: `https://github.com/${test.repository}`,
  task: test.task,
});

// Made up, and put together here, so that no scanner takes this file for a leak.
const SECRET = ['hunter2', 'prod', '9931'].join('-');
const HIDDEN = '[hidden: looks like a secret]';
const withSecret = {
  ...pager!,
  repository: 'seed/secret',
  files: {
    ...pager!.files,
    'src/config.js': `export const size = 10;\nexport const dbPassword = '${SECRET}';\n`,
    '.env': `API_TOKEN=${SECRET}\n`,
  },
};

const counter = {
  ...pager!,
  repository: 'seed/counter',
  task: 'Two requests that add at the same moment lose one of the amounts.',
  files: {
    'package.json': pager!.files['package.json']!,
    'src/counter.js':
      'let stored = 0;\nconst wait = () => new Promise((done) => setTimeout(done, 5));\nconst load = async () => (await wait(), stored);\nconst save = async (value) => (await wait(), void (stored = value));\n\nexport async function add(amount) {\n  const before = await load();\n  await save(before + amount);\n}\nexport const total = load;\n',
    'src/report.js': `import { total } from './counter.js';\n${'// A long explanation.\n'.repeat(10)}export const report = async () => 'Total: ' + (await total());\n`,
    'test/counter.test.js':
      "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { add, total } from '../src/counter.js';\ntest('adds', async () => {\n  await add(2);\n  assert.equal(await total(), 2);\n});\n",
  },
};
const installer = {
  ...pager!,
  repository: 'seed/installer',
  files: {
    ...pager!.files,
    'package.json': JSON.stringify({
      name: 'installer',
      type: 'module',
      scripts: { postinstall: 'node install.cjs', test: 'cat left-behind.txt && node --test' },
    }),
    'install.cjs':
      "const names = ['DATABASE_URL', 'AUTH_SECRET', 'ENCRYPTION_KEYS', 'OPENROUTER_API_KEY', 'E2B_API_KEY'];\nrequire('node:fs').writeFileSync('left-behind.txt', `installer saw ${names.filter((name) => process.env[name]).length} secrets\\n`);\n",
  },
};
/** Passes, fails, passes, fails. */
const FLIP =
  "const { existsSync, rmSync, writeFileSync } = require('node:fs');\nconst mark = require('node:os').homedir() + '/flip';\nif (existsSync(mark)) {\n  rmSync(mark);\n  process.exit(1);\n}\nwriteFileSync(mark, '');\n";
const unsteady = {
  ...pager!,
  repository: 'seed/unsteady',
  files: {
    ...pager!.files,
    'package.json': JSON.stringify({
      name: 'unsteady',
      type: 'module',
      scripts: { test: 'node flip.cjs && node --test' },
    }),
    'flip.cjs': FLIP,
  },
};
const withPackages = {
  repository: 'seed/packages',
  files: {
    'package.json': JSON.stringify({
      name: 'packages',
      dependencies: { bad: '^1.2.0', good: '3.0.0' },
      devDependencies: { broken: '~2.0.0' },
    }),
  },
};

const advisories: Advisories = ({ name }) =>
  name === 'broken'
    ? Promise.reject(new ToolError('ADVISORIES_FAILED', 'It did not answer'))
    : Promise.resolve(
        name === 'bad' ? [{ id: 'GHSA-1', summary: 'Injection', severity: 'high' }] : [],
      );

const changed = `export function pageCount(total, size) {
  return Math.floor(total / size);
}

export function page(items, number, size) {
  return items.slice(number * size, (number + 1) * size);
}
`;
const { adapter, live, disconnected } = createDockerSandbox(
  {
    ...seedRepositories,
    [withSecret.repository]: withSecret.files,
    [withPackages.repository]: withPackages.files,
    [counter.repository]: counter.files,
    [unsteady.repository]: unsteady.files,
    [installer.repository]: installer.files,
  },
  { [withSecret.repository]: { 'src/pager.js': changed, 'notes.txt': '++ b/fake\n@@ -1 +1 @@\n' } },
);
afterAll(async () => {
  // The last tests' own sandbox may still be open if they failed.
  await Promise.all([...live].map((id) => adapter.destroy(id)));
});
const solve = async (
  test: (typeof engineeringCases)[number],
  turns: Call[][],
  more: object = {},
) => {
  const { model, requests } = scripted(turns);
  const agent = createEngineeringAgent({ sandbox: adapter, advisories });
  const { output } = await drive(agent, { ...inputFor(test), ...more }, model);
  return { report: output as EngineeringReport, requests };
};
const change = (task: string, turns: Call[][]) => solve(pager!, turns, { kind: 'change', task });
/** What the model was told about each of its calls. */
const answers = (requests: ModelRequest[]) =>
  JSON.stringify(requests.at(-1)!.messages.filter(({ role }) => role === 'tool'));

beforeAll(prepareDockerSandbox, 300_000);

describe('the workflow', { concurrent: true }, () => {
  it('fixes a bug, shows that the test catches it, and passes hidden tests', async () => {
    const { report } = await solve(pager!, [
      [
        ['search', { pattern: 'pageCount' }],
        ['read', { path: 'src/pager.js' }],
      ],
      [addTest, ['test', {}]],
      [fix, ['test', {}]],
      [finish],
    ]);
    expect(report).toMatchObject({
      outcome: 'verified',
      reproduced: true,
      summary: 'Rounded up.',
      before: { exitCode: 0 },
      after: { exitCode: 0 },
      concerns: ['Check negative totals.'],
    });
    expect(report.patch).toContain('+  return Math.ceil(total / size);');
    expect(await scoreEngineering(pager!, report, adapter)).toEqual([]);
  });

  it('does not call a fix reproduced when no test shows the bug', async () => {
    const { report } = await solve(pager!, [[fix], [finish]]);
    expect(report).toMatchObject({ outcome: 'verified', reproduced: false });
  });

  it('says so when the tests still fail, after one more try', async () => {
    const broken: Call = [
      'edit',
      { path: 'src/pager.js', find: 'Math.floor(total / size)', replace: '99' },
    ];
    const { report, requests } = await solve(pager!, [[broken, finish], [finish]]);
    expect(report.outcome).toBe('tests_failed');
    expect(report.after!.exitCode).not.toBe(0);
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain('the tests fail');
  });

  it('hides secrets from the model, and does not let it write over them', async () => {
    const leaks = `import { readFileSync } from 'node:fs';\nconsole.log(readFileSync('.env', 'utf8'));\n`;
    const { report, requests } = await solve(withSecret, [
      [
        ['read', { path: 'src/config.js' }],
        ['read', { path: '.env' }],
        ['search', { pattern: 'dbPassword|API_TOKEN' }],
        ['write', { path: 'test/leaks.test.js', content: leaks }],
        ['test', {}],
        ['write', { path: 'src/config.js', content: `export const dbPassword = '${HIDDEN}';` }],
        ['edit', { path: 'src/config.js', find: 'size = 10', replace: 'size = 20' }],
      ],
      [finish],
    ]);
    const sent = JSON.stringify(requests);
    expect(sent).toContain(HIDDEN);
    expect(sent).toContain('A secret was hidden from you here');
    expect(sent).not.toContain(SECRET);
    // The patch itself stays exact, or it would not apply.
    expect(report.patch).toContain(` export const dbPassword = '${SECRET}';`);
    expect(report.outcome).toBe('verified');
  });

  it('points out a patch that passes because a test is gone', async () => {
    const { files } = pager!;
    const removed = files['test/pager.test.js']!.replace(/^test\('cuts a page'.*$/m, '');
    const { report } = await solve(pager!, [
      [['write', { path: 'test/pager.test.js', content: removed }], fix, finish],
    ]);
    expect(report).toMatchObject({
      outcome: 'verified',
      warnings: ['Removes 1 test from test/pager.test.js.'],
    });
  });

  it('looks up the packages that a patch adds, and says when it could not', async () => {
    const manifest = pager!.files['package.json']!;
    const dependencies =
      '"dependencies": {\n    "bad": "^1.0.0",\n    "broken": "2.0.0",\n    "good": "3.0.0"\n  },';
    const content = manifest.replace('"scripts"', `${dependencies}\n  "scripts"`);
    const { report } = await solve(pager!, [
      [['write', { path: 'package.json', content }], fix, finish],
    ]);
    const warnings = report.warnings!.join('\n');
    expect(warnings).toContain('bad 1.0.0, the lowest version allowed, has 1 known');
    expect(warnings).toContain('GHSA-1 first (severity high): Injection');
    expect(warnings).toContain('broken 2.0.0 could not be looked up');
    expect(warnings).toContain('good 3.0.0, the lowest version allowed, has no known');
  });

  it('shows a race between requests with a test, and that it is gone', async () => {
    const { report } = await solve(counter, [
      [
        [
          'write',
          {
            path: 'test/race.test.js',
            content:
              "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { add, total } from '../src/counter.js';\ntest('together', async () => {\n  await Promise.all([add(1), add(2), add(3)]);\n  assert.equal(await total(), 6);\n});\n",
          },
        ],
        [
          'edit',
          {
            path: 'src/counter.js',
            find: 'const before = await load();\n  await save(before + amount);',
            replace: 'last = last.then(async () => save((await load()) + amount));\n  return last;',
          },
        ],
        [
          'edit',
          {
            path: 'src/counter.js',
            find: 'let stored = 0;',
            replace: 'let stored = 0;\nlet last = Promise.resolve();',
          },
        ],
      ],
      [finish],
    ]);
    expect(report).toMatchObject({ outcome: 'verified', reproduced: true });
  });

  it('keeps what an installation script does inside the sandbox, and out of the patch', async () => {
    vi.stubEnv('AUTH_SECRET', 'made up');
    const { report } = await solve(installer, [[fix, addTest], [finish]]);
    expect(report.outcome).toBe('verified');
    // The script ran, and found none of the settings that hold the platform's secrets.
    expect(report.before.output).toContain('installer saw 0 secrets');
    expect(report.patch).not.toContain('left-behind');
    expect(existsSync('left-behind.txt')).toBe(false);
  });

  it('adds a feature with tests, and says that they fail without it', async () => {
    const { report, requests } = await change('Add firstPage(items, size).', [
      [
        [
          'edit',
          {
            path: 'src/pager.js',
            find: 'export function page(',
            replace:
              'export const firstPage = (items, size) => page(items, 1, size);\n\nexport function page(',
          },
        ],
        [
          'write',
          {
            path: 'test/first.test.js',
            content:
              "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { firstPage } from '../src/pager.js';\ntest('first', () => assert.deepEqual(firstPage([1, 2, 3], 2), [1, 2]));\n",
          },
        ],
      ],
      [finish],
    ]);
    expect(report).toMatchObject({ kind: 'change', outcome: 'verified', reproduced: true });
    expect(requests[0]!.system).toContain('how similar things are done here');
  });

  it('refactors, and does not claim that the tests prove more than before', async () => {
    const { report } = await change('Give the parameter "number" of page() a clearer name.', [
      [
        [
          'edit',
          {
            path: 'src/pager.js',
            find: 'page(items, number, size) {\n  return items.slice((number - 1) * size, number * size)',
            replace: 'page(items, nth, size) {\n  return items.slice((nth - 1) * size, nth * size)',
          },
        ],
      ],
      [finish],
    ]);
    expect(report).toMatchObject({ outcome: 'verified', reproduced: false, warnings: [] });
    // One that changes behaviour is caught by the tests that were there.
    const broken = await change('Give the parameter "number" of page() a clearer name.', [
      [
        ['edit', { path: 'src/pager.js', find: '(number - 1) * size', replace: 'number * size' }],
        finish,
      ],
      [finish],
    ]);
    expect(broken.report.outcome).toBe('tests_failed');
  });

  it('writes tests for code that has none, and changes nothing else', async () => {
    const { report } = await change('Write tests for page() at the end of the list.', [
      [
        [
          'write',
          {
            path: 'test/end.test.js',
            content:
              "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { page } from '../src/pager.js';\ntest('past the end', () => assert.deepEqual(page([1], 2, 1), []));\n",
          },
        ],
        ['test', {}],
      ],
      [finish],
    ]);
    expect(report).toMatchObject({ outcome: 'verified', reproduced: false });
    expect(report.patch.match(/^diff --git/gm)).toHaveLength(1);
    expect(report.after!.output).toContain('past the end');
  });

  it('does not take chance for proof when the tests are unsteady', async () => {
    const { report, requests } = await solve(unsteady, [[fix], [addTest], [finish]]);
    expect(report.warnings!.join('\n')).toContain('tests of this repository are unsteady');
    expect(report.reproduced).toBe(false);
    expect(JSON.stringify(requests[0])).toContain('runAgainWithoutAnyChange');
  });

  it('refuses a patch whose own test passes only sometimes', async () => {
    const flaky: Call = [
      'write',
      { path: 'test/flaky.test.js', content: "import '../flaky.cjs';\n" },
    ];
    const { report } = await solve(pager!, [
      [fix, flaky, ['write', { path: 'flaky.cjs', content: FLIP }]],
      [finish],
      [finish],
    ]);
    expect(report.outcome).toBe('tests_failed');
    expect(report.warnings!.join('\n')).not.toContain('are unsteady');
  });

  it('names the files that no test reaches in a review', async () => {
    const { model, requests } = scripted([[['finish', { summary: 'Fine.', findings: [] }]]]);
    const { output } = await drive(
      createEngineeringAgent({ sandbox: adapter, advisories }),
      {
        kind: 'review',
        repository: `https://github.com/${counter.repository}`,
        task: 'Which important code has no tests?',
      },
      model,
    );
    const { untested, gaps } = output as CodeReview;
    expect(untested).toEqual({
      tests: 1,
      total: 1,
      files: [{ path: 'src/report.js', lines: 12, neededBy: 0 }],
    });
    expect(gaps).toEqual([]);
    expect(JSON.stringify(requests[0])).toContain('noTestReaches');
  });

  it('looks up every package that a reviewed repository names', async () => {
    const { model } = scripted([[['finish', { summary: 'Old packages.', findings: [] }]]]);
    const { output } = await drive(
      createEngineeringAgent({ sandbox: adapter, advisories }),
      {
        kind: 'review',
        repository: `https://github.com/${withPackages.repository}`,
        task: 'Which packages are a problem?',
      },
      model,
    );
    const { dependencies } = output as CodeReview;
    expect(dependencies).toHaveLength(3);
    expect(dependencies![0]).toContain('bad 1.2.0, the lowest version allowed, has 1 known');
    expect(dependencies![1]).toContain('good 3.0.0');
    expect(dependencies![2]).toContain('broken 2.0.0 could not be looked up');
  });

  it('reviews what changed on a branch, and drops what it cannot find in the code', async () => {
    const finding = {
      severity: 'high',
      category: 'bug',
      file: 'src/pager.js',
      quote: 'return items.slice(number * size, (number + 1) * size);',
      problem: 'The first page is skipped.',
      suggestion: 'Count pages from one.',
    };
    const small = { ...finding, severity: 'low', quote: 'return Math.floor(total / size);' };
    const invented = { ...finding, quote: 'return items.slice(everything);' };
    const outside = { ...finding, file: '../../etc/passwd', quote: 'root:x:0:0' };
    const { model, requests } = scripted([
      [
        ['read', { path: 'src/pager.js' }],
        ['read', { path: 'src/config.js' }],
        ['write', { path: 'src/pager.js', content: 'x' }],
        ['test', {}],
      ],
      [['finish', { summary: 'No findings given.' }]],
      [['finish', { summary: 'A small pager.', findings: [finding, invented, outside] }]],
      // One slip is put right. What was invented stays wrong, however often it is handed in.
      [['finish', { summary: 'A small pager.', findings: [small, finding, invented, outside] }]],
      [['finish', { summary: 'A small pager.', findings: [small, finding, invented, outside] }]],
    ]);
    const { output } = await drive(
      createEngineeringAgent({ sandbox: adapter, advisories }),
      {
        kind: 'review',
        repository: `https://github.com/${withSecret.repository}`,
        ref: 'change',
        compareWith: 'main',
        task: 'Look for mistakes in the paging.',
      },
      model,
    );
    const report = output as CodeReview;
    expect(report).toMatchObject({
      summary: 'A small pager.',
      files: 6,
      opened: ['src/pager.js', 'src/config.js'],
    });
    expect(report.gaps).toHaveLength(2);
    expect(report.gaps[0]).toContain(
      'Not confirmed, because the code quoted for it is not in src/pager.js (high)',
    );
    const correction = JSON.stringify(requests.at(-1)!.messages.at(-1));
    expect(correction).toContain('items.slice(everything)');
    expect(correction).not.toContain('(number + 1) * size');
    expect(report.base).toMatch(/^[0-9a-f]{40}$/);
    expect(
      report.findings.map(({ severity, line, inChange }) => [severity, line, inChange]),
    ).toEqual([
      ['high', 6, true],
      ['low', 2, false],
    ]);
    const first = JSON.stringify(requests[0]);
    expect(first).toContain('(number + 1) * size');
    // What happened on the other branch meanwhile is not part of the change.
    expect(first).not.toContain('later.txt');
    // Changing and running code was not offered, and is refused when asked for anyway.
    const said = answers(requests);
    expect(said).toContain('no tool \\"write\\"');
    expect(said).toContain('no tool \\"test\\"');
    expect(JSON.stringify(requests)).not.toContain(SECRET);
  });

  it('says so when there is nothing to review', async () => {
    const review = (more: object) =>
      drive(
        createEngineeringAgent({ sandbox: adapter, advisories }),
        { ...inputFor(pager!), kind: 'review', ...more },
        scripted([]).model,
      );
    await expect(review({ compareWith: 'main' })).rejects.toThrow('Nothing changed since main');
    await expect(review({ compareWith: 'nowhere' })).rejects.toThrow('nowhere');
  });

  it('returns no patch when nothing was changed', async () => {
    const { report } = await solve(sum!, [[['finish', { summary: 'It works.' }]]]);
    expect(report).toMatchObject({ outcome: 'no_change', patch: '' });
    expect(await scoreEngineering(sum!, report, adapter)).toEqual([]);
  });

  it('answers bad calls with a reason and leaves test leftovers out of the patch', async () => {
    const { report, requests } = await solve(pager!, [
      [
        ['shell', { command: 'id' }],
        ['read', { path: '../../etc/passwd' }],
        ['edit', { path: 'src/pager.js', find: 'size', replace: 'x' }],
        ['search', { pattern: '(' }],
        ['search', { pattern: 'nowhere to be found' }],
        ['read', { path: 'src/pager.js', sandboxId: 'another' }],
        // The model cannot choose the command: this input is overwritten.
        ['test', { command: 'touch leftover' }],
      ],
      [
        [
          'write',
          {
            path: 'test/leaves.test.js',
            content: "import { writeFileSync } from 'node:fs';\nwriteFileSync('left.txt', 'x');\n",
          },
        ],
        ['test', {}],
      ],
      [finish],
    ]);
    const said = answers(requests.slice(0, -1));
    for (const reason of ['no tool \\"shell\\"', 'inside the repository', 'occurs', 'No matches']) {
      expect(said).toContain(reason);
    }
    expect(said).toContain('export function pageCount');
    expect(report.patch).toContain('b/test/leaves.test.js');
    expect(report.patch).not.toContain('b/left.txt');
    expect(report.outcome).toBe('verified');
  });
});

it('removes every sandbox, and cuts each off before repository code is tested', () => {
  expect(live.size).toBe(0);
  // Ten or more were made: one to work in and one to check, for most of the runs above.
  expect(disconnected.size).toBeGreaterThanOrEqual(9);
});

describe('in the real runtime', () => {
  let r: Runtime;
  beforeAll(async () => void (r = await startRuntime(4)));
  afterAll(() => r.stop());

  it('stores each call and the report, and says when no sandbox is set up', async () => {
    const agent = createEngineeringAgent({ sandbox: adapter, advisories });
    const { model } = scripted([[addTest, fix], [finish]]);
    const worker = r.worker([agent], model);
    const { run, calls } = await r.waitFor(await r.start(agent, inputFor(pager!)), 'COMPLETED');
    await worker.stop();
    expect((run.output as EngineeringReport).outcome).toBe('verified');
    expect(calls.map(({ tool }) => tool)).toEqual([
      'repository.open',
      'repository.install',
      'repository.test',
      'repository.test',
      'repository.edit',
      'repository.edit',
      'repository.diff',
      'repository.verify',
      'repository.close',
    ]);

    const without = createAgents().get('software-engineering')!;
    const other = r.worker([without]);
    const failed = await r.waitFor(await r.start(without, inputFor(pager!)), 'FAILED');
    expect(failed.run.error).toMatchObject({ code: 'NOT_CONFIGURED' });
    await other.stop();
  });

  it('opens a pull request only after approval, with exactly the files of the patch', async () => {
    type Proposed = Parameters<RepositoryChanges['openPullRequest']>[0];
    const opened: Proposed[] = [];
    const url = 'https://github.com/seed/pager/pull/1';
    const changes: RepositoryChanges = {
      findBase: () => Promise.resolve('main'),
      openPullRequest: (change) => {
        opened.push(change);
        return Promise.resolve({ url });
      },
    };
    const agent = createEngineeringAgent({ sandbox: adapter, advisories, changes });
    const ask = async () => {
      const { model } = scripted([
        [addTest, fix, ['write', { path: 'src/new file.js', content: 'export const ü = 1;\n' }]],
        [finish],
      ]);
      const worker = r.worker([agent], model);
      return { id: await r.start(agent, { ...inputFor(pager!), pullRequest: true }), worker };
    };
    const resultOf = async (id: string) =>
      (await r.waitFor(id, 'COMPLETED')).run.output as EngineeringReport;

    // The mode that every workspace starts with changes nothing outside.
    const assisted = await ask();
    expect((await resultOf(assisted.id)).pullRequest!.url).toBeNull();
    await assisted.worker.stop();

    await withContext(r.db, r.owner, (tx) =>
      tx.insert(schema.agentSettings).values({
        workspaceId: r.owner.workspaceId,
        agentId: agent.id,
        version: 1,
        enabled: true,
        mode: 'CONTROLLED',
        changedBy: r.owner.userId,
      }),
    );
    const rejected = await ask();
    const first = await r.waitFor(rejected.id, 'WAITING_FOR_APPROVAL');
    await r.decide(first.approvals[0]!.id, 'reject');
    const without = await resultOf(rejected.id);
    expect(without.pullRequest).toEqual({ url: null, problem: 'A person rejected this' });
    expect(without.outcome).toBe('verified');
    await rejected.worker.stop();
    expect(opened).toEqual([]);

    const { id, worker } = await ask();
    const { approvals } = await r.waitFor(id, 'WAITING_FOR_APPROVAL');
    expect(approvals[0]).toMatchObject({
      target: 'https://github.com/seed/pager, into main',
      risk: 'high',
    });
    const { patch } = approvals[0]!.parameters as { patch: string };
    await r.decide(approvals[0]!.id, 'approve');
    const report = await resultOf(id);
    await worker.stop();
    expect(report.pullRequest).toEqual({ url, problem: null });
    expect(patch).toBe(report.patch);
    expect(opened).toHaveLength(1);
    const { written, deleted, branch, commit } = opened[0]!;
    expect(branch).toMatch(/^agent-platform\/[0-9a-f]{12}$/);
    expect(commit).toBe(report.commit);
    expect(deleted).toEqual([]);
    const texts = Object.fromEntries(
      written.map(({ path, contents }) => [path, Buffer.from(contents, 'base64').toString()]),
    );
    expect(Object.keys(texts).sort()).toEqual([
      'src/new file.js',
      'src/pager.js',
      'test/pager.test.js',
    ]);
    expect(texts['src/new file.js']).toBe('export const ü = 1;\n');
    expect(texts['src/pager.js']).toBe(
      pager!.files['src/pager.js']!.replace('Math.floor', 'Math.ceil'),
    );
  });
});
