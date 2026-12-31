import { defineAgent, defineTool, ToolError } from '@platform/agent-runtime';
import { z } from 'zod';

/**
 * Exercises every part of the runtime without touching anything outside it. Its result depends only
 * on its input, except in the `model` scenario, which makes one real model call.
 */

const note = z.string().max(500);

const echo = defineTool({
  name: 'diagnostic.echo',
  version: '1',
  description: 'Waits for the given time, then returns the note it was given.',
  input: z.object({ note, delayMs: z.number().int().min(0).max(5_000) }),
  output: z.object({ note }),
  permission: 'execution:run',
  risk: 'low',
  effect: 'reads',
  repeatable: true,
  timeoutMs: 10_000,
  maxOutputBytes: 10_000,
  maxPerMinute: 600,
  target: () => 'nothing',
  async execute(input, { signal }) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, input.delayMs);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason as Error);
      });
    });
    return { note: input.note };
  },
});

const guarded = defineTool({
  name: 'diagnostic.guarded',
  version: '2',
  description: 'Changes nothing. It is marked high risk so that it always needs approval.',
  input: z.object({ note }),
  output: z.object({ note }),
  permission: 'execution:run',
  risk: 'high',
  // It stands in for a real change, to try out modes and approvals.
  effect: 'changes',
  repeatable: true,
  timeoutMs: 5_000,
  maxOutputBytes: 10_000,
  maxPerMinute: 60,
  target: () => 'nothing',
  execute: (input) => Promise.resolve({ note: input.note }),
});

const failing = defineTool({
  name: 'diagnostic.fail',
  version: '1',
  description: 'Always reports a failure.',
  input: z.object({}),
  output: z.object({}),
  permission: 'execution:run',
  risk: 'low',
  effect: 'reads',
  repeatable: true,
  timeoutMs: 5_000,
  maxOutputBytes: 10_000,
  maxPerMinute: 60,
  target: () => 'nothing',
  execute: () => Promise.reject(new ToolError('DIAGNOSTIC_FAILURE', 'Failed as asked')),
});

const input = z.object({
  scenario: z
    .enum(['ok', 'approval', 'fail', 'loop', 'model'])
    .meta({ title: 'What to check', description: 'The model check makes one small paid call.' }),
  note: note.default('hello').meta({ title: 'Note' }),
  /** For `ok`: how many echo steps to take, and how long each one lasts. */
  steps: z.number().int().min(1).max(10).default(3).meta({ title: 'Steps' }),
  delayMs: z.number().int().min(0).max(5_000).default(0).meta({ title: 'Pause in each step, ms' }),
  /** For `model`. */
  model: z.string().max(100).default('anthropic/claude-haiku-5-5').meta({ title: 'Model' }),
});

export const diagnosticAgent = defineAgent({
  id: 'diagnostic',
  version: '1',
  name: 'Diagnostic',
  description: 'Checks that this installation can run agents. It changes nothing.',
  isFor: ['Trying out runs, approvals, limits and the connection to a model'],
  isNotFor: ['Any real work'],
  data: { readsPrivate: false, asksOutside: false },
  input,
  state: z.object({ input, notes: z.array(z.string()) }),
  output: z.object({ notes: z.array(z.string()) }),
  tools: [echo, guarded, failing],
  // Its one change is pretended, so it can show how a change waits for a person.
  defaultMode: 'CONTROLLED',
  limits: { maxSteps: 12, maxTokens: 5_000, maxActiveMs: 2 * 60_000 },
  start: (parsed) => ({ next: parsed.scenario, state: { input: parsed, notes: [] } }),
  steps: {
    async ok({ state, call }) {
      const { note, steps, delayMs } = state.input;
      const result = await call(echo, { note: `${note} ${state.notes.length + 1}`, delayMs });
      const notes = [...state.notes, result.note];
      return notes.length < steps
        ? { next: 'ok', state: { ...state, notes } }
        : { done: { notes } };
    },
    async approval({ state, call }) {
      const { note } = state.input;
      const before = await call(echo, { note, delayMs: 0 });
      const after = await call(
        guarded,
        { note },
        { reason: 'The diagnostic asks for approval on purpose.', impact: 'None.' },
      );
      return { done: { notes: [before.note, after.note] } };
    },
    async fail({ call }) {
      await call(failing, {});
      return { done: { notes: [] } };
    },
    async loop({ state }) {
      return { next: 'loop', state };
    },
    async model({ state, generate }) {
      const answer = await generate({
        model: state.input.model,
        system: 'Reply with the single word OK.',
        messages: [{ role: 'user', content: state.input.note }],
        maxOutputTokens: 1_000,
      });
      return { done: { notes: [answer.text] } };
    },
  },
});
