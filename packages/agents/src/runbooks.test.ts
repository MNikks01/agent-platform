import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAgents } from './index.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const agents = [...createAgents().values()].filter(({ id }) => id !== 'diagnostic');
const overview = read('docs/runbooks/README.md');

/** What the owner's specification asks of each runbook, in section 10.9. */
const SECTIONS = [
  'Operate',
  'Integrations',
  'Permissions',
  'Configuration',
  'Common failures',
  'Troubleshooting',
  'Recovery',
  'Known limitations',
  'Monitoring',
  'Escalation',
];

it.each(agents.map((agent) => [agent.id, agent] as const))(
  'the runbook of %s names every tool, and every reason its run can end with',
  (id, agent) => {
    const runbook = read(`docs/runbooks/${id}.md`);
    const headings = [...runbook.matchAll(/^## (.+)$/gm)].map(([, title]) => title);
    expect(headings).toEqual(SECTIONS);
    for (const { name } of agent.tools) expect(runbook).toContain(`\`${name}\``);

    const folder = `packages/agents/src/${id}/`;
    const source = readdirSync(new URL(folder, root))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .map((file) => read(folder + file))
      .join('\n');
    const codes = [...source.matchAll(/new (?:Run|Tool)Error\(\s*'([A-Z_]+)'/g)];
    for (const [, code] of codes) expect(runbook + overview).toContain(`\`${code}\``);
  },
);

it('the overview explains every way in which the runtime or a model ends a run', () => {
  const source = read('packages/agent-runtime/src/runner.ts') + read('apps/worker/src/model.ts');
  const codes = [...source.matchAll(/(?:new RunError\(\s*|code: )'([A-Z_]+)'/g)];
  expect(codes.length).toBeGreaterThan(5);
  for (const [, code] of codes) expect(overview).toContain(`\`${code}\``);
});
