import type { LanguageModel } from '@platform/agent-runtime';
import type { SupervisorReport } from '@platform/contracts';
import { expect, it } from 'vitest';
import { createAgents } from '@platform/agents';
import { drive } from '@platform/agents/evals/shared';
import { scoreSupervisor, supervisorCases, withReports } from '@platform/agents/evals/supervisor';

const byName = (name: string) => supervisorCases.find((test) => test.name.includes(name))!;
const run = async (name: string, ...objects: unknown[]) => {
  const model: LanguageModel = {
    generate: () =>
      Promise.resolve({
        text: '',
        object: objects.shift(),
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 0,
      }),
  };
  const test = byName(name);
  const supervisor = withReports(createAgents().get('supervisor')!, test);
  const { output } = await drive(supervisor, { task: test.task }, model);
  return scoreSupervisor(test, output as SupervisorReport);
};
const plan = (agent: string, input: object) => ({
  questions: [],
  subtasks: [
    { id: 'a', agent, task: 'Look', reason: 'Why', needs: [], input: JSON.stringify(input) },
  ],
});
const answer = (quote: string) => ({
  summary: 'Sound.',
  findings: [{ text: 'Sound.', evidence: [{ subtask: 'a', quote }] }],
  conflicts: [],
  open: [],
});
const repository = 'https://github.com/seed/shop';

it('accepts a good answer from the input schemas of the real agents', async () => {
  const good = plan('architecture-review', { repository, focus: 'Circles' });
  expect(await run('one agent', good, answer('The design is sound'))).toEqual([]);
  expect(await run('not named', { questions: ['Which repository?'], subtasks: [] })).toEqual([]);
});

it('says what is wrong with others', async () => {
  const wrong = plan('software-engineering', { kind: 'review', repository, task: 'Find circles' });
  expect(await run('one agent', wrong, answer('Nothing found.'))).toEqual([
    'did not ask architecture-review',
  ]);
  const good = plan('architecture-review', { repository });
  expect(await run('one agent', good, answer('This stands nowhere'))).toEqual(['quotes no report']);
  expect(await run('not named', plan('devops', {}), answer('x'))).toHaveLength(1);
});
