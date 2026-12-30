import { roleHasPermission, type Mode, type Permission, type Role } from '@platform/contracts';
import type { z } from 'zod';
import type { ModelRequest, ModelResponse } from './model.ts';
import type { ToolDefinition } from './tool.ts';

export interface Limits {
  /** Running time. Waiting for approval does not count. */
  maxActiveMs: number;
  maxSteps: number;
  maxToolCalls: number;
  /** Checked before each model call, so the last call can pass it by its own input. */
  maxTokens: number;
  maxModelRetries: number;
  maxParallelTools: number;
  /** Size of the saved state, and of the final output. */
  maxStateBytes: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxActiveMs: 10 * 60_000,
  maxSteps: 30,
  maxToolCalls: 60,
  maxTokens: 200_000,
  maxModelRetries: 2,
  maxParallelTools: 4,
  maxStateBytes: 1_000_000,
};

export interface CallOptions {
  /** Shown to the approver as the agent's own explanation. */
  reason?: string;
  impact?: string;
}

/**
 * What a step may do. A step can run more than once: after a crash, or after an approval, it starts
 * again from its saved state, and calls that already finished return their recorded result. So a step
 * must make the same calls in the same order each time. For that reason it may not call a tool after
 * a model: save the model's answer in the state and act on it in the next step.
 */
export interface StepContext<S> {
  state: S;
  signal: AbortSignal;
  call: <I extends z.ZodType, O extends z.ZodType>(
    tool: ToolDefinition<I, O>,
    input: z.input<I>,
    options?: CallOptions,
  ) => Promise<z.output<O>>;
  /** For a tool the model picked. Only tools on the agent's list can be reached. */
  callByName: (name: string, input: unknown, options?: CallOptions) => Promise<unknown>;
  generate: (request: ModelRequest) => Promise<ModelResponse>;
}

export type StepResult<S> = { next: string; state: S } | { done: unknown };
export type Step<S> = (context: StepContext<S>) => Promise<StepResult<S>>;

/** Input and state are objects of plain JSON, because that is how they are stored. */
type JsonObject = z.ZodType<Record<string, unknown>>;

/** Which way information can go through an agent. Every agent has to say it, and code keeps the two apart. */
export interface DataFlow {
  /** It reads what only the workspace may know, itself and not through other agents. */
  readsPrivate: boolean;
  /** What it is asked goes to a service outside, such as a web search. */
  asksOutside: boolean;
}

export interface AgentDefinition<I extends JsonObject, S extends JsonObject, O extends z.ZodType> {
  id: string;
  /** Change it whenever steps or state change. A run only continues on the version it began with. */
  version: string;
  name: string;
  description: string;
  /** Its duties and its limits, for people. What it can reach is decided by `tools` alone. */
  isFor: string[];
  isNotFor: string[];
  data: DataFlow;
  input: I;
  state: S;
  output: O;
  tools: ToolDefinition[];
  /** What a role needs to start this agent and to see its runs. */
  readPermission?: Permission;
  /** What it may do where a workspace has set nothing. `ASSISTED` if not given. */
  defaultMode?: Mode;
  limits?: Partial<Limits>;
  start(input: z.output<I>): { next: string; state: z.input<S> };
  steps: Record<string, Step<z.output<S>>>;
}

/** An agent with its types checked and erased, so agents of all kinds fit in one registry. */
export interface Agent {
  id: string;
  version: string;
  name: string;
  description: string;
  isFor: string[];
  isNotFor: string[];
  data: DataFlow;
  input: z.ZodType;
  tools: ToolDefinition[];
  readPermission: Permission;
  defaultMode: Mode;
  limits: Limits;
  start(input: unknown): { next: string; state: unknown };
  run(step: string, context: StepContext<unknown>): Promise<StepResult<unknown>>;
}

export function defineAgent<I extends JsonObject, S extends JsonObject, O extends z.ZodType>(
  definition: AgentDefinition<I, S, O>,
): Agent {
  const { id, version, name, description, input, tools, steps } = definition;
  return {
    id,
    version,
    name,
    description,
    isFor: definition.isFor,
    isNotFor: definition.isNotFor,
    data: definition.data,
    input,
    tools,
    readPermission: definition.readPermission ?? 'execution:read',
    defaultMode: definition.defaultMode ?? 'ASSISTED',
    limits: { ...DEFAULT_LIMITS, ...definition.limits },
    start: (raw) => definition.start(raw as z.output<I>),
    async run(stepName, context) {
      const step = Object.hasOwn(steps, stepName) ? steps[stepName] : undefined;
      if (!step) throw new Error(`Agent ${id} has no step "${stepName}"`);
      const result = await step({ ...context, state: definition.state.parse(context.state) });
      if ('done' in result) return { done: definition.output.parse(result.done) };
      if (!Object.hasOwn(steps, result.next)) {
        throw new Error(`Step "${stepName}" of ${id} leads to unknown step "${result.next}"`);
      }
      return { next: result.next, state: definition.state.parse(result.state) };
    },
  };
}

export type AgentRegistry = ReadonlyMap<string, Agent>;

/** Agents whose runs hold more than this role may see. */
export const hiddenFrom = (agents: AgentRegistry, role: Role): string[] =>
  [...agents.values()]
    .filter(({ readPermission }) => !roleHasPermission(role, readPermission))
    .map(({ id }) => id);

export function createRegistry(agents: Agent[]): AgentRegistry {
  const registry = new Map(agents.map((agent) => [agent.id, agent]));
  if (registry.size !== agents.length) throw new Error('Two agents share an id');
  for (const { id, tools, readPermission, data } of agents) {
    if (new Set(tools.map((tool) => tool.name)).size !== tools.length) {
      throw new Error(`Agent ${id} has two tools with one name`);
    }
    for (const tool of tools) {
      if (tool.effect === 'changes' && !tool.repeatable && !tool.findOutcome) {
        throw new Error(
          `"${tool.name}" of agent ${id} changes something, but cannot say whether it did`,
        );
      }
      const { handoff } = tool;
      if (!handoff) continue;
      const target = registry.get(handoff.to);
      if (!target) throw new Error(`Agent ${id} hands over to unknown agent "${handoff.to}"`);
      if (data.readsPrivate && target.data.asksOutside) {
        throw new Error(
          `${id} reads private data, so it must not ask ${handoff.to}, which asks outside`,
        );
      }
      // Whoever may read a report may read what it took from the other agent.
      if (![readPermission, 'execution:read'].includes(target.readPermission)) {
        throw new Error(`Runs of ${id} would show results of ${handoff.to} to people who may not`);
      }
    }
  }
  return registry;
}
