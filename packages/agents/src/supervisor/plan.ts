import type { Agent } from '@platform/agent-runtime';
import { z } from 'zod';

/** What code decides about a plan of the model: whether it can be carried out, and in which order. */

/** An agent that can be asked, and the one field of its input that takes free text. */
export interface Helper {
  agent: Pick<
    Agent,
    'id' | 'name' | 'description' | 'isFor' | 'isNotFor' | 'data' | 'input' | 'limits'
  >;
  textField: string;
}

/** As many as the runtime lets one run ask. */
export const MAX_SUBTASKS = 3;

const planned = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
  agent: z.string(),
  task: z.string().trim().min(1).max(500),
  reason: z.string().trim().min(1).max(1_000),
  needs: z.array(z.string()),
  input: z.record(z.string(), z.unknown()),
});
export type Subtask = z.output<typeof planned>;

export const planShape = z.object({
  questions: z
    .array(z.string())
    .describe('Only what must be known and cannot be assumed safely. Then leave "subtasks" empty'),
  subtasks: z.array(
    z.object({
      id: z.string().describe('A short name, such as cluster-check'),
      agent: z.string().describe('The id of one of the agents'),
      task: z.string().describe('What it should find out or do, in one sentence'),
      reason: z.string().describe('Why the task needs this'),
      needs: z.array(z.string()).describe('Ids of subtasks whose reports it must have first'),
      input: z
        .string()
        .describe(
          'What the agent gets: the text of a JSON object that fits the "input" schema of this agent, such as {"question": "Which versions of the library are affected?"}. Never the name of the agent',
        ),
    }),
  ),
});

/** Set by code, or only for a person: which run to go on from, what to restart, whether to push. */
const NOT_FOR_THE_MODEL = ['model', 'earlierRun', 'restart', 'pullRequest'];
const ADDRESS = /https?:\/\/[^\s"'<>)]+/g;
const bare = (address: string) => address.replace(/(\.git)?[/.,;]*$/, '').toLowerCase();

/** The schema of an agent's input, as the model sees it. */
export function inputSchemaOf({ agent }: Helper): unknown {
  const schema = z.toJSONSchema(agent.input, { io: 'input', unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>;
  };
  const properties = Object.fromEntries(
    Object.entries(schema.properties ?? {}).filter(([name]) => !NOT_FOR_THE_MODEL.includes(name)),
  );
  return { ...schema, properties };
}

/**
 * Puts subtasks in an order in which each comes after what it needs. Of a circle nothing is left over,
 * which is how it is noticed.
 */
export function inOrder<T extends { id: string; needs: string[] }>(subtasks: T[]): T[] {
  const ordered: T[] = [];
  let waiting = subtasks;
  for (;;) {
    const done = new Set(ordered.map(({ id }) => id));
    const ready = waiting.filter(({ needs }) => needs.every((id) => done.has(id)));
    if (!ready.length) return ordered;
    ordered.push(...ready);
    waiting = waiting.filter((item) => !ready.includes(item));
  }
}

/** The subtasks in order, or what is wrong with them, in words that the model can act on. */
export function checkPlan(
  given: z.output<typeof planShape>['subtasks'],
  helpers: ReadonlyMap<string, Helper>,
  { task, model }: { task: string; model: string },
): { subtasks: Subtask[] } | { problems: string[] } {
  const problems: string[] = [];
  if (given.length > MAX_SUBTASKS) problems.push(`At most ${MAX_SUBTASKS} subtasks are possible.`);
  if (new Set(given.map(({ id }) => id)).size !== given.length) {
    problems.push('Two subtasks have the same id.');
  }
  const own = new Set((task.match(ADDRESS) ?? []).map(bare));
  const subtasks: Subtask[] = [];
  for (const item of given) {
    const helper = helpers.get(item.agent);
    if (!helper) {
      problems.push(`${item.id}: there is no agent "${item.agent}".`);
      continue;
    }
    // Reports can hold private data and orders from strangers. Neither may shape what is sent outside.
    if (helper.agent.data.asksOutside && item.needs.length) {
      problems.push(
        `${item.id}: ${helper.agent.name} sends its request outside, so it cannot get reports of other agents. Its "needs" must be empty.`,
      );
    }
    const strange = item.needs.filter((id) => !given.some((other) => other.id === id));
    if (strange.length) problems.push(`${item.id}: needs unknown subtasks ${strange.join(', ')}.`);
    let input: unknown;
    try {
      input = JSON.parse(item.input);
    } catch {
      problems.push(
        `${item.id}: "input" must be the text of one JSON object, such as {"${helper.textField}": "..."}, and "${item.input.slice(0, 50)}" is not JSON.`,
      );
      continue;
    }
    const parsed = planned.safeParse({ ...item, input });
    if (!parsed.success) {
      problems.push(`${item.id}: ${z.prettifyError(parsed.error)}`);
      continue;
    }
    const kept = Object.fromEntries(
      Object.entries(parsed.data.input).filter(([name]) => !NOT_FOR_THE_MODEL.includes(name)),
    );
    const complete = { ...kept, model };
    const accepted = helper.agent.input.safeParse(complete);
    if (!accepted.success) {
      problems.push(
        `${item.id}: ${helper.agent.name} does not accept its input. ${z.prettifyError(accepted.error)}`,
      );
    }
    // Where an agent works is the person's choice. The model must not make up a place.
    const rest = { ...kept, [helper.textField]: '' };
    for (const address of JSON.stringify(rest).match(ADDRESS) ?? []) {
      if (!own.has(bare(address))) problems.push(`${item.id}: ${address} is not in the task.`);
    }
    subtasks.push({ ...parsed.data, input: complete });
  }
  // First whoever asks outside: the runtime refuses it once a run has read private data.
  const asksInside = ({ agent }: Subtask) => !helpers.get(agent)!.agent.data.asksOutside;
  const ordered = inOrder(
    subtasks.toSorted((a, b) => Number(asksInside(a)) - Number(asksInside(b))),
  );
  if (!problems.length && ordered.length < subtasks.length) {
    problems.push('The subtasks need each other in a circle.');
  }
  return problems.length ? { problems } : { subtasks: ordered };
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
/** Shorter passages stand in many places. */
export const MIN_QUOTE = 8;

/** Every text and number of a report, one after another. */
function* textsOf(value: unknown): Generator<string> {
  if (typeof value === 'string' || typeof value === 'number') yield String(value);
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) yield* textsOf(item);
}

/** Whether a passage stands in one text of the report. Pieces of two texts do not count. */
export function standsIn(report: unknown, quote: string): boolean {
  const wanted = tidy(quote);
  if (wanted.length < MIN_QUOTE) return false;
  for (const text of textsOf(report)) if (tidy(text).includes(wanted)) return true;
  return false;
}
