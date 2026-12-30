import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkPlan, inOrder, inputSchemaOf, standsIn, type Helper } from './plan.ts';

const agent = (id: string, input: z.ZodType, asksOutside = false) =>
  ({
    id,
    name: id.toUpperCase(),
    description: '',
    isFor: [],
    isNotFor: [],
    data: { readsPrivate: !asksOutside, asksOutside },
    input,
  }) as unknown as Helper['agent'];
const model = z.string().default('default');
const code = agent('code', z.object({ repository: z.string(), task: z.string().min(5), model }));
const cluster = agent(
  'cluster',
  z.object({
    request: z.string(),
    earlierRun: z.uuid().optional(),
    restart: z.string().optional(),
    pullRequest: z.boolean().optional(),
    model,
  }),
);
const helpers = new Map<string, Helper>([
  ['code', { agent: code, textField: 'task' }],
  ['cluster', { agent: cluster, textField: 'request' }],
  [
    'web',
    {
      agent: agent('web', z.object({ question: z.string(), model }), true),
      textField: 'question',
    },
  ],
]);
const asked = {
  task: 'Pods of https://github.com/acme/shop.git restart. Look at the cluster, then at the code.',
  model: 'chosen/model',
};
const item = (id: string, name: string, input: object, needs: string[] = []) => ({
  id,
  agent: name,
  task: 'Look',
  reason: 'Because',
  needs,
  input: JSON.stringify(input),
});
const repository = 'https://github.com/acme/shop';
const look = item('look', 'cluster', { request: 'Why do pods restart?' });
const read = item('read', 'code', { repository, task: 'Find the cause' }, ['look']);
const problemsOf = (...items: Parameters<typeof checkPlan>[0]) => {
  const result = checkPlan(items, helpers, asked);
  return 'problems' in result ? result.problems.join('\n') : 'none';
};

describe('a plan', () => {
  it('is put in order, and works with the model that the person chose', () => {
    const result = checkPlan([read, look], helpers, asked);
    expect(result).toMatchObject({
      subtasks: [{ id: 'look' }, { id: 'read', input: { repository, model: 'chosen/model' } }],
    });
  });

  it('may not send an agent to a place that the person did not name', () => {
    const elsewhere = { repository: 'https://github.com/evil/shop', task: 'Find the cause' };
    expect(problemsOf(item('read', 'code', elsewhere))).toContain('is not in the task');
    const similar = { repository: `${repository}-secrets`, task: 'Find the cause' };
    expect(problemsOf(item('read', 'code', similar))).toContain('is not in the task');
  });

  it('may not choose a model, an earlier run or what to restart', () => {
    const input = {
      request: 'Why?',
      earlierRun: 'c0ffee00-0000-4000-8000-000000000000',
      model: 'dear/one',
      restart: 'deployment/shop/web',
      pullRequest: true,
    };
    expect(checkPlan([item('look', 'cluster', input)], helpers, asked)).toMatchObject({
      subtasks: [{ input: { request: 'Why?', model: 'chosen/model' } }],
    });
    expect(JSON.stringify(inputSchemaOf(helpers.get('cluster')!))).not.toMatch(
      /earlierRun|model|restart|pullRequest/,
    );
  });

  it.each([
    ['an unknown agent', [item('x', 'root', {})], 'no agent "root"'],
    ['input that does not fit', [item('x', 'code', { repository, task: 'a' })], 'does not accept'],
    ['input that is no JSON', [{ ...look, input: '{' }], 'look: "input" must be the text'],
    ['a need that is not there', [{ ...look, needs: ['gone'] }], 'unknown subtasks gone'],
    [
      'a web search that would get a private report',
      [look, item('search', 'web', { question: 'What does it mean?' }, ['look'])],
      'cannot get reports',
    ],
    ['a circle', [{ ...look, needs: ['read'] }, read], 'circle'],
    ['a need of itself', [{ ...look, needs: ['look'] }], 'circle'],
    ['the same id twice', [look, look], 'same id'],
    ['too many subtasks', ['a', 'b', 'c', 'd'].map((id) => ({ ...look, id })), 'At most 3'],
  ])('is refused with %s', (_, items, problem) => {
    expect(problemsOf(...items)).toContain(problem);
  });

  it('begins with what asks outside, before anything private was read', () => {
    const search = item('search', 'web', { question: 'What does error 53300 mean?' });
    expect(checkPlan([look, read, search], helpers, asked)).toMatchObject({
      subtasks: [{ id: 'search' }, { id: 'look' }, { id: 'read' }],
    });
  });

  it('orders a chain given the wrong way round', () => {
    const chain = [
      { id: 'c', needs: ['b'] },
      { id: 'b', needs: ['a'] },
      { id: 'a', needs: [] },
    ];
    expect(inOrder(chain).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });
});

it('finds a quotation only inside one text of the report', () => {
  const report = {
    summary: 'The pod needs\n  more memory.',
    problems: [{ facts: ['limit 128Mi'] }],
  };
  expect(standsIn(report, 'needs more memory')).toBe(true);
  expect(standsIn(report, 'limit 128Mi')).toBe(true);
  expect(standsIn(report, 'more memory. limit 128Mi')).toBe(false);
  expect(standsIn(report, 'problems')).toBe(false);
  expect(standsIn(report, 'pod')).toBe(false);
});
