import type { LanguageModel, ModelRequest } from '@platform/agent-runtime';
import { createArchitectureAgent } from '@platform/agents/architecture-review';
import { architectureRepositories } from '@platform/agents/evals/architecture-review';
import { createDockerSandbox, drive, prepareDockerSandbox } from '@platform/agents/evals/shared';
import type { ArchitectureReport } from '@platform/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type Call = [name: string, input: object];
/** One list of tool calls for each time the model is asked, the last one again and again. */
function scripted(turns: Call[][]) {
  const requests: ModelRequest[] = [];
  const model: LanguageModel = {
    generate(request) {
      const { model, system, messages, maxOutputTokens } = request;
      requests.push(structuredClone({ model, system, messages, maxOutputTokens }));
      offered.push(request.tools!.map(({ name }) => name));
      const calls = turns.length > 1 ? turns.shift()! : turns[0]!;
      return Promise.resolve({
        text: '',
        object: undefined,
        toolCalls: calls.map(([name, input], i) => ({
          id: `${requests.length}-${i}`,
          name,
          input,
        })),
        finishReason: 'stop',
        inputTokens: 100,
        outputTokens: 10,
        costMicroUsd: 1,
      });
    },
  };
  const offered: string[][] = [];
  return { model, requests, offered };
}

// Made up, and put together here, so that no scanner takes this file for a leak.
const SECRET = ['hunter2', 'prod', '9931'].join('-');
const workspace = {
  'package.json': JSON.stringify({ name: 'shop', private: true }),
  'packages/db/package.json': JSON.stringify({ name: '@shop/db', author: { name: 'somebody' } }),
  'packages/db/src/index.ts': `export const dbPassword = '${SECRET}';\nexport const load = () => 1;\n`,
  'packages/db/src/index.test.ts': "import { x } from './gone.ts';\n",
  'packages/db/dist/index.js': "import './index.js';\n",
  'apps/api/package.json': JSON.stringify({ name: '@shop/api' }),
  'apps/api/src/main.ts':
    "import { load } from '@shop/db';\nimport {\n  a,\n} from './a.ts';\nload(a);\n",
  'apps/api/src/a.ts': "import { b } from './b.ts';\nexport const a = b;\n",
  'apps/api/src/b.ts':
    "import { a } from './a.ts';\nexport const b = 1;\nexport const c = () => a;\n",
  'apps/api/src/types.ts': "import type {\n  Main,\n} from './main.ts';\nexport type X = Main;\n",
  'tools/gen/main.go': 'package main\n',
  'odd name/it\'s "here".ts': "import './missing.ts';\n",
};
const { adapter, live, disconnected } = createDockerSandbox({
  ...architectureRepositories,
  'seed/workspace': workspace,
  'seed/empty': { 'README.md': 'Nothing here.\n' },
});
beforeAll(prepareDockerSandbox, 300_000);
afterAll(async () => {
  await Promise.all([...live].map((id) => adapter.destroy(id)));
});

const review = async (repository: string, turns: Call[][]) => {
  const { model, requests, offered } = scripted(turns);
  const agent = createArchitectureAgent({ sandbox: adapter });
  const input = { repository: `https://github.com/${repository}` };
  const { output } = await drive(agent, input, model);
  return { report: output as ArchitectureReport, requests, offered };
};
const finding = {
  severity: 'medium',
  effort: 'small',
  area: 'coupling',
  problem: 'The two files need each other.',
  consequence: 'Neither can change alone.',
  suggestion: 'Move b out.',
  evidence: [{ file: 'apps/api/src/b.ts', quote: "import { a } from './a.ts';" }],
};
const finish = (more: object = {}): Call => [
  'finish',
  { summary: 'Two parts.', findings: [], decisions: [], ...more },
];
const decision = {
  question: 'Where does b belong?',
  options: [
    { name: 'Leave it', gains: 'No work', costs: 'The circle stays' },
    { name: 'Move it', gains: 'No circle', costs: 'A new file' },
  ],
  recommendation: 'Move it.',
};

describe('an architecture review', { concurrent: true }, () => {
  it('counts the structure of a workspace itself, from the real files', async () => {
    const { report, requests } = await review('seed/workspace', [[finish()]]);
    const { structure } = report;
    expect(structure.components.map(({ name, files }) => [name, files]).sort()).toEqual([
      ['apps/api', 4],
      ['odd name', 1],
      ['packages/db', 1],
    ]);
    expect(structure.components.find(({ name }) => name === 'apps/api')!.uses).toEqual([
      { name: 'packages/db', imports: 1 },
    ]);
    // The import of types alone closes no circle, and what is built or tested is left out.
    expect(structure.fileCircles).toEqual([['apps/api/src/a.ts', 'apps/api/src/b.ts']]);
    expect(structure.unresolved).toBe(1);
    expect(report.diagram).toContain('-->|1|');
    expect(report.gaps.join('\n')).toContain('Imports in Go are not counted');
    expect(JSON.stringify(requests[0])).toContain('fileCircles');
  });

  it('keeps only what its code proves, the most severe first', async () => {
    const invented = {
      ...finding,
      evidence: [{ file: 'apps/api/src/b.ts', quote: 'eval(input)' }],
    };
    const outside = { ...finding, evidence: [{ file: '../../etc/passwd', quote: 'root:x:0:0' }] };
    const partly = {
      ...finding,
      severity: 'high',
      evidence: [...invented.evidence, ...finding.evidence],
    };
    const findings = [finding, invented, outside, partly];
    const { report } = await review('seed/workspace', [
      [finish({ findings, decisions: [decision] })],
    ]);
    expect(report.findings.map(({ severity, evidence }) => [severity, evidence])).toEqual([
      ['high', [{ ...finding.evidence[0]!, line: 1 }]],
      ['medium', [{ ...finding.evidence[0]!, line: 1 }]],
    ]);
    expect(report.decisions).toHaveLength(1);
    expect(report.gaps.join('\n')).toContain('2 of 4 findings quoted only code');
  });

  it('only reads, hides secrets, and is cut off from the network before the model is asked', async () => {
    const { report, requests, offered } = await review('seed/workspace', [
      [
        ['read', { path: 'packages/db/src/index.ts' }],
        ['write', { path: 'a', content: 'b' }],
        ['test', {}],
        ['repository.close', {}],
        ['read', { path: '../.ssh/id_rsa' }],
      ],
      [['finish', { summary: 'No findings given.' }]],
      [finish({ decisions: [decision] })],
    ]);
    expect(offered[0]).toEqual(['search', 'read', 'finish']);
    const said = JSON.stringify(requests.at(-1)!.messages.filter(({ role }) => role === 'tool'));
    for (const name of ['write', 'test', 'repository.close']) {
      expect(said).toContain(`no tool \\"${name}\\"`);
    }
    expect(JSON.stringify(requests)).not.toContain(SECRET);
    expect(report.opened).toEqual(['packages/db/src/index.ts']);
    // Nothing was proved, so there is nothing to decide.
    expect(report.decisions).toEqual([]);
    expect(createArchitectureAgent().tools.every(({ effect }) => effect === 'reads')).toBe(true);
  });

  it('ends by itself when the model never does', async () => {
    const { report, offered } = await review('seed/orders', [[['search', { pattern: 'price' }]]]);
    expect(offered).toHaveLength(30);
    expect(offered.at(-1)).toEqual(['finish']);
    expect(report.summary).toContain('turn limit');
    expect(report.structure.fileCircles).toEqual([['src/domain/pricing.js', 'src/web/orders.js']]);
  });

  it('says what it can about a repository without code', async () => {
    const { report } = await review('seed/empty', [[finish({ summary: 'There is no code.' })]]);
    expect(report).toMatchObject({
      files: 1,
      structure: { files: 0, components: [] },
      findings: [],
    });
  });
});

it('removes every sandbox, each of them cut off', () => {
  expect(live.size).toBe(0);
  expect(disconnected.size).toBeGreaterThan(4);
});

it('says so when no sandbox service is set up', async () => {
  const { model } = scripted([[finish()]]);
  const input = { repository: 'https://github.com/seed/empty' };
  await expect(drive(createArchitectureAgent(), input, model)).rejects.toMatchObject({
    code: 'NOT_CONFIGURED',
  });
});
