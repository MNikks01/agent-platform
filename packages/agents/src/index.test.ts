import { expect, it } from 'vitest';
import { z } from 'zod';
import { createAgents, withDefaultModel } from './index.ts';

it('suggests the model of this installation, and keeps what else an agent asks for', () => {
  const usual = createAgents();
  const agents = withDefaultModel(usual, 'nvidia/some-model');
  expect([...agents.keys()]).toEqual([...usual.keys()]);
  for (const [id, { input }] of agents) {
    const before = z.toJSONSchema(usual.get(id)!.input, { io: 'input' });
    const model = before.properties!.model as object;
    before.properties!.model = { ...model, default: 'nvidia/some-model' };
    expect(z.toJSONSchema(input, { io: 'input' }), id).toEqual(before);
  }
  const { input } = agents.get('deep-research')!;
  expect(input.parse({ question: 'Which port does it use?' })).toMatchObject({
    model: 'nvidia/some-model',
  });
});
