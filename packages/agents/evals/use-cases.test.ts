import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { evaluationResults } from '../src/evaluation-results.ts';
import { createAgents } from '../src/index.ts';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const page = read('docs/verification/use-cases.md');
const rows = [...page.matchAll(/^\| ([A-Z]{2}-A?\d+) +\| .+? \| `(\w+)` +\| (.*) \|$/gm)].map(
  ([, id = '', status = '', evidence = '']) => ({ id, status, evidence }),
);
const ids = rows.map(({ id }) => id);

it('has every scenario of the specification once', () => {
  const specification = read('docs/agent-specification.md');
  const wanted = [...specification.matchAll(/^(?:\| |- )([A-Z]{2}-A?\d+)(?: \||:)/gm)];
  expect(wanted.length).toBeGreaterThan(150);
  expect(ids).toEqual(wanted.map(([, id]) => id));
});

it('names only tests that exist, and a test or evaluation for whatever is called tested', () => {
  for (const { id, status, evidence } of rows) {
    const tests = [...evidence.matchAll(/\]\(\.\.\/\.\.\/([^)]+)\): “([^”]+)”/g)];
    for (const [, path = '', title = ''] of tests) {
      expect(read(path).includes(title), `${id}: ${path} has “${title}”`).toBe(true);
    }
    const isTested = status === 'TESTED_PASS';
    // The next test compares the evaluations that are named with their results.
    const isEvaluated = /Real model, [\w-]+: “/.test(evidence);
    if (isTested) expect(tests.length > 0 || isEvaluated, `${id} names its evidence`).toBe(true);
  }
});

it('agrees with the newest evaluation of each agent', () => {
  for (const { id, status, evidence } of rows) {
    for (const [, agent, name] of evidence.matchAll(/Real model, ([\w-]+): “([^”]+)”/g)) {
      const newest = evaluationResults.findLast(({ agentId }) => agentId === agent);
      const found = newest?.cases.find((item) => item.name === name);
      expect(found, `${id}: ${agent} was evaluated with “${name}”`).toBeDefined();
      expect(status, id).toBe(found?.problems.length ? 'TESTED_FAIL' : 'TESTED_PASS');
    }
  }
});

/** The least share of all tries that the version we ship has to pass. */
const ENOUGH = 0.8;

// The diagnostic agent asks no model.
it.each([...createAgents().values()].filter(({ id }) => id !== 'diagnostic'))(
  '$id was evaluated in the version we ship, and passed',
  ({ id, version }) => {
    const newest = evaluationResults.findLast(({ agentId }) => agentId === id);
    expect(newest?.agentVersion, `run the evaluation of ${id} and commit its result`).toBe(version);
    const { cases } = newest!;
    const total = cases.reduce((sum, { tries = 1 }) => sum + tries, 0);
    const right = cases.reduce(
      (sum, { problems, passed }) => sum + (passed ?? (problems.length ? 0 : 1)),
      0,
    );
    expect(right / total).toBeGreaterThanOrEqual(ENOUGH);
  },
);
