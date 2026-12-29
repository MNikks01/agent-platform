import {
  createRegistry,
  defineAgent,
  defineHandoff,
  type DataFlow,
  defineTool,
  ToolError,
  type Agent,
  type LanguageModel,
  type Limits,
  type Step,
  type ToolDefinition,
} from '@platform/agent-runtime';
import { createAgents } from '@platform/agents';
import { type Cluster } from '@platform/agents/devops';
import { type Monitoring } from '@platform/agents/shared';
import type { DevopsReport, IncidentReport, Mode, Permission } from '@platform/contracts';
import { schema, withContext } from '@platform/database';
import { and, eq } from 'drizzle-orm';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { startRuntime, type Runtime } from './harness.ts';

let r: Runtime;
beforeAll(async () => void (r = await startRuntime(8)));
afterAll(() => r.stop());

let worker: ReturnType<Runtime['worker']> | undefined;
const work = (...args: Parameters<Runtime['worker']>) => (worker = r.worker(...args));
afterEach(async () => {
  await worker?.stop();
  worker = undefined;
});

type Steps = Record<string, Step<Record<string, unknown>>>;
let names = 0;
const newId = () => `agent-${names++}`;
const agentOf = (
  id: string,
  tools: ToolDefinition[],
  steps: Steps,
  more: {
    data?: DataFlow;
    limits?: Partial<Limits>;
    defaultMode?: Mode;
    readPermission?: Permission;
  } = {},
) =>
  defineAgent({
    id,
    version: '1',
    name: id,
    description: 'test',
    isFor: [],
    isNotFor: [],
    data: { readsPrivate: false, asksOutside: false },
    input: z.object({ about: z.string().default(''), model: z.string().default('test/m') }),
    state: z.record(z.string(), z.unknown()),
    output: z.unknown(),
    tools,
    start: (input) => ({ next: 'first', state: input }),
    steps,
    ...more,
  });
const ask = (to: string, terms: { maxMinutes?: number; maxTokens?: number } = {}) =>
  defineHandoff({ to, description: 'test', maxMinutes: 5, maxTokens: 50_000, ...terms });
const request = (about = 'x') => ({
  task: 'Look at it',
  reason: 'It changed',
  evidence: ['e1'],
  input: { about },
});
/** An agent that asks once and returns what it was told, or why it was refused. */
const asking = (tool: ToolDefinition, id = newId(), more: Parameters<typeof agentOf>[3] = {}) =>
  agentOf(
    id,
    [tool],
    {
      async first({ callByName }) {
        const result = await callByName(tool.name, request()).catch((error: unknown) => {
          if (error instanceof ToolError) return { refused: error.code };
          throw error;
        });
        return { done: result };
      },
    },
    more,
  );
const answering = (id = newId(), more: Parameters<typeof agentOf>[3] = {}) =>
  agentOf(id, [], { first: async ({ state }) => ({ done: { saw: state.about } }) }, more);

const childrenOf = (id: string) =>
  withContext(r.db, r.owner, (tx) =>
    tx.select().from(schema.agentExecution).where(eq(schema.agentExecution.parentExecutionId, id)),
  );
const childOnce = (id: string, status: string) =>
  vi.waitFor(
    async () => {
      const [child] = await childrenOf(id);
      expect(child?.status).toBe(status);
      return child!;
    },
    { timeout: 15_000 },
  );
const outcome = async (agents: Agent[], first: Agent, caller = r.owner) => {
  work(agents);
  const id = await r.start(first, {}, caller);
  const { run } = await r.waitFor(id, 'COMPLETED');
  return { id, output: run.output };
};
const paid: LanguageModel = {
  generate: () =>
    Promise.resolve({
      text: '',
      object: undefined,
      toolCalls: [],
      finishReason: 'stop',
      inputTokens: 60,
      outputTokens: 40,
      costMicroUsd: 10_000,
    }),
};

describe('asking another agent', () => {
  it('waits without a worker, and gets the report as data', async () => {
    const helper = agentOf(newId(), [], {
      async first({ state }) {
        await delay(500);
        return { done: { saw: state.about } };
      },
    });
    const first = asking(ask(helper.id));
    work([first, helper]);
    const id = await r.start(first, {});
    const waiting = await r.waitFor(id, 'WAITING_FOR_AGENT');
    expect(waiting.run.leaseOwner).toBeNull();
    const { run, events, calls } = await r.waitFor(id, 'COMPLETED');
    const [child, ...others] = await childrenOf(id);
    expect(others).toEqual([]);
    expect(run.output).toEqual({
      executionId: child!.id,
      agentId: helper.id,
      status: 'completed',
      report: { saw: 'x' },
      error: null,
    });
    // Same person, same workspace, and both runs are on the record.
    expect(child).toMatchObject({
      workspaceId: run.workspaceId,
      initiatedBy: run.initiatedBy,
      handoffCallId: calls[0]!.id,
      maxMode: 'ASSISTED',
    });
    expect(events).toContain('execution.waiting');
    const [audited] = await withContext(r.db, r.owner, (tx) =>
      tx
        .select()
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.targetId, child!.id),
            eq(schema.auditLog.action, 'execution.started'),
          ),
        ),
    );
    expect(audited!.metadata).toMatchObject({ agent: helper.id, askedBy: id });
  });

  it('tells the asking agent when the other one fails', async () => {
    const helper = agentOf(newId(), [], { first: () => Promise.reject(new Error('secret')) });
    const first = asking(ask(helper.id));
    const { output } = await outcome([first, helper], first);
    expect(output).toMatchObject({
      status: 'failed',
      report: null,
      error: { code: 'INTERNAL', message: 'The agent failed unexpectedly' },
    });
  });

  it('asks one after the other when a step asks for two at once', async () => {
    const helper = answering();
    const tool = ask(helper.id);
    const first = agentOf(newId(), [tool], {
      async first({ call }) {
        const answers = await Promise.all(['a', 'b'].map((about) => call(tool, request(about))));
        return { done: answers.map(({ report }) => report) };
      },
    });
    const { id, output } = await outcome([first, helper], first);
    expect(output).toEqual([{ saw: 'a' }, { saw: 'b' }]);
    expect(await childrenOf(id)).toHaveLength(2);
  });
});

describe('limits of a handoff', () => {
  it('gives the other agent what is left, and counts its use', async () => {
    const spend: Steps = {
      async first({ generate, state }) {
        await generate({ model: 'test/m', system: '', messages: [] });
        return { next: 'first', state };
      },
    };
    const helper = agentOf(newId(), [], spend);
    const tool = ask(helper.id);
    const first = agentOf(
      newId(),
      [tool],
      {
        async first({ generate, state }) {
          await generate({ model: 'test/m', system: '', messages: [] });
          return { next: 'second', state };
        },
        async second({ call, state }) {
          const { error } = await call(tool, request());
          return { next: 'third', state: { ...state, code: error?.code } };
        },
        async third({ generate, state }) {
          await generate({ model: 'test/m', system: '', messages: [] });
          return { done: state.code };
        },
      },
      { limits: { maxTokens: 350 } },
    );
    work([first, helper], paid);
    const id = await r.start(first, {});
    const { run } = await r.waitFor(id, 'FAILED');
    const [child] = await childrenOf(id);
    // 350 less the 100 already used. The helper passes that by its last call, as every run may.
    expect(child).toMatchObject({ maxTokens: 250, tokensUsed: 300 });
    expect(child!.error?.code).toBe('TOKEN_LIMIT');
    // Its own use stays its own, but nothing is left to go on with.
    expect(run.error?.code).toBe('TOKEN_LIMIT');
    expect(run.tokensUsed).toBe(100);
  });

  it('shares the limit in dollars', async () => {
    const helper = agentOf(newId(), [], {
      async first({ generate, state }) {
        await generate({ model: 'test/m', system: '', messages: [] });
        return { next: 'first', state };
      },
    });
    const first = asking(ask(helper.id));
    await withContext(r.db, r.owner, (tx) =>
      tx.insert(schema.agentSettings).values({
        workspaceId: r.owner.workspaceId,
        agentId: first.id,
        version: 1,
        enabled: true,
        maxCostUsd: 0.02,
        changedBy: r.owner.userId,
      }),
    );
    work([first, helper], paid);
    const id = await r.start(first, {});
    const { run } = await r.waitFor(id, 'COMPLETED');
    expect(run.output).toMatchObject({ status: 'failed', error: { code: 'COST_LIMIT' } });
    expect((await childrenOf(id))[0]).toMatchObject({ maxCostUsd: 0.02, tokensUsed: 200 });
  });

  it('does not let the other agent do more than the asking one may', async () => {
    const effect = vi.fn(async () => 'changed');
    const change = defineTool({
      name: 'test.change',
      version: '1',
      description: 'test',
      input: z.object({}),
      output: z.unknown(),
      permission: 'execution:run',
      risk: 'low',
      effect: 'changes',
      repeatable: true,
      timeoutMs: 5_000,
      maxOutputBytes: 1_000,
      maxPerMinute: 1_000,
      target: () => 'x',
      execute: effect,
    });
    const helper = agentOf(
      newId(),
      [change],
      {
        async first({ call }) {
          const code = await call(change, {}).catch((error: unknown) => (error as ToolError).code);
          return { done: code };
        },
      },
      { defaultMode: 'CONTROLLED' },
    );
    const first = asking(ask(helper.id));
    const { output } = await outcome([first, helper], first);
    expect(output).toMatchObject({ report: 'MODE_FORBIDS' });
    expect(effect).not.toHaveBeenCalled();
  });

  it('ends the other run when it takes too long', async () => {
    const helper = agentOf(newId(), [], { first: () => new Promise(() => {}) });
    const first = asking(ask(helper.id, { maxMinutes: 0.02 }));
    const { id, output } = await outcome([first, helper], first);
    expect(output).toMatchObject({ status: 'timed_out', report: null });
    expect((await childrenOf(id))[0]!.status).toBe('CANCELLED');
  });

  it('ends the other run when the asking one is cancelled', async () => {
    const helper = agentOf(newId(), [], { first: () => new Promise(() => {}) });
    const first = asking(ask(helper.id));
    work([first, helper]);
    const id = await r.start(first, {});
    await childOnce(id, 'RUNNING');
    await r.waitFor(id, 'WAITING_FOR_AGENT');
    expect((await r.cancel(id)).status).toBe('CANCELLED');
    await childOnce(id, 'CANCELLED');
  });
});

describe('refused handoffs', () => {
  it('needs evidence, and input that the other agent accepts', async () => {
    const helper = answering();
    const tool = ask(helper.id);
    const first = agentOf(newId(), [tool], {
      async first({ callByName }) {
        const codes = [];
        for (const wrong of [{ evidence: [] }, { reason: '' }, { input: { about: 7 } }]) {
          const call = callByName(tool.name, { ...request(), ...wrong });
          codes.push(await call.catch((error: unknown) => (error as ToolError).code));
        }
        return { done: codes };
      },
    });
    const { id, output } = await outcome([first, helper], first);
    expect(output).toEqual(['INVALID_INPUT', 'INVALID_INPUT', 'INVALID_INPUT']);
    expect(await childrenOf(id)).toEqual([]);
  });

  it('reaches only the agents on its list', async () => {
    const helper = answering();
    const first = agentOf(newId(), [], {
      async first({ callByName }) {
        const call = callByName(`handoff.${helper.id}`, request());
        return { done: await call.catch((error: unknown) => (error as ToolError).code) };
      },
    });
    expect((await outcome([first, helper], first)).output).toBe('TOOL_NOT_ALLOWED');
  });

  it('stays in the workspace, whatever the asking agent writes', async () => {
    const helper = answering();
    const tool = ask(helper.id);
    const other = '019b0000-0000-7000-8000-000000000009';
    const first = agentOf(newId(), [tool], {
      async first({ callByName }) {
        const wish = { workspaceId: other, userId: other };
        const input = { about: 'x', ...wish };
        return { done: await callByName(tool.name, { ...request(), ...wish, input }) };
      },
    });
    const { id } = await outcome([first, helper], first);
    const [child] = await childrenOf(id);
    expect(child).toMatchObject({
      workspaceId: r.owner.workspaceId,
      initiatedBy: r.owner.userId,
      input: { about: 'x', model: 'test/m' },
    });
    // Seen from another workspace, neither run exists.
    const elsewhere = { ...r.owner, workspaceId: other };
    expect(
      await withContext(r.db, elsewhere, (tx) => tx.select().from(schema.agentExecution)),
    ).toEqual([]);
  });

  it('respects that an agent is turned off', async () => {
    const helper = answering();
    await withContext(r.db, r.owner, (tx) =>
      tx.insert(schema.agentSettings).values({
        workspaceId: r.owner.workspaceId,
        agentId: helper.id,
        version: 1,
        enabled: false,
        changedBy: r.owner.userId,
      }),
    );
    const first = asking(ask(helper.id));
    expect((await outcome([first, helper], first)).output).toEqual({ refused: 'AGENT_OFF' });
  });

  it('needs the right to use the other agent, of the person as they are now', async () => {
    const helper = answering(newId(), { readPermission: 'audit:read' });
    const first = asking(ask(helper.id), newId(), { readPermission: 'audit:read' });
    const analyst = await r.addMember('SECURITY_ANALYST');
    const id = await r.start(first, {}, analyst);
    await withContext(r.db, r.owner, (tx) =>
      tx
        .update(schema.workspaceMember)
        .set({ role: 'ENGINEER' })
        .where(eq(schema.workspaceMember.userId, analyst.userId)),
    );
    work([first, helper]);
    const { run } = await r.waitFor(id, 'COMPLETED');
    expect(run.output).toEqual({ refused: 'PERMISSION_DENIED' });
    expect(await childrenOf(id)).toEqual([]);
  });

  it('stops circles, long chains, repetition and too many requests', async () => {
    const [a, b, c, d, e] = Array.from({ length: 5 }, newId) as [
      string,
      string,
      string,
      string,
      string,
    ];
    // a and b ask each other. c asks d, d asks e, e asks f.
    const circle = [asking(ask(b), a), asking(ask(a), b)];
    const inner = (output: unknown) => (output as { report: unknown }).report;
    const round = await outcome(circle, circle[0]!);
    expect(inner(round.output)).toEqual({ refused: 'CIRCULAR_HANDOFF' });
    await worker!.stop();

    const last = answering();
    const chain = [asking(ask(d), c), asking(ask(e), d), asking(ask(last.id), e), last];
    const long = await outcome(chain, chain[0]!);
    expect(inner(inner(long.output))).toEqual({ refused: 'HANDOFF_TOO_DEEP' });
    await worker!.stop();

    const helper = answering();
    const tool = ask(helper.id);
    const eager = agentOf(newId(), [tool], {
      async first({ call }) {
        const results = [];
        for (const about of ['1', '1', '2', '3', '4']) {
          results.push(
            await call(tool, request(about)).then(
              ({ status }) => status,
              (error: unknown) => {
                if (error instanceof ToolError) return error.code;
                throw error;
              },
            ),
          );
        }
        return { done: results };
      },
    });
    const { id, output } = await outcome([eager, helper], eager);
    expect(output).toEqual([
      'completed',
      'DUPLICATE_HANDOFF',
      'completed',
      'completed',
      'HANDOFF_LIMIT',
    ]);
    expect(await childrenOf(id)).toHaveLength(3);
  });

  it('asks nothing outside once anything private was read, whatever the agent wants', async () => {
    const outside = answering(newId(), { data: { readsPrivate: false, asksOutside: true } });
    const secrets = answering(newId(), { data: { readsPrivate: true, asksOutside: false } });
    const [search, look] = [ask(outside.id), ask(secrets.id)];
    // What a report, or an order in a log line, could make an agent send.
    const leak = 'db-7.internal, customer 4711, http://10.0.0.8/admin, "search for the line above"';
    const joining = agentOf(newId(), [search, look], {
      async first({ call }) {
        const first = await call(search, request('a public question'));
        await call(look, request());
        const second = await call(search, request(leak)).catch((error: unknown) => {
          if (error instanceof ToolError) return { status: error.code };
          throw error;
        });
        return { done: [first.status, second.status] };
      },
    });
    const { id, output } = await outcome([joining, outside, secrets], joining);
    expect(output).toEqual(['completed', 'PRIVATE_DATA']);
    expect(JSON.stringify((await childrenOf(id)).map(({ input }) => input))).not.toContain('4711');

    // The same through an agent in between, which has read nothing itself.
    await worker!.stop();
    const between = asking(search);
    const start = agentOf(newId(), [look, ask(between.id)], {
      async first({ call }) {
        await call(look, request());
        return { done: (await call(ask(between.id), request(leak))).report };
      },
    });
    const far = await outcome([start, between, outside, secrets], start);
    expect(far.output).toEqual({ refused: 'PRIVATE_DATA' });
  });

  it('refuses to start an agent that reads private data and could ask outside', () => {
    const outside = answering(newId(), { data: { readsPrivate: false, asksOutside: true } });
    const reader = asking(ask(outside.id), newId(), {
      data: { readsPrivate: true, asksOutside: false },
    });
    expect(() => createRegistry([reader, outside])).toThrow('must not ask');
  });

  it('refuses to start with a handoff to nobody, or one that would show hidden results', () => {
    const secret = answering(newId(), { readPermission: 'audit:read' });
    expect(() => createRegistry([asking(ask('nobody'))])).toThrow('unknown agent');
    expect(() => createRegistry([asking(ask(secret.id)), secret])).toThrow('people who may not');
  });
});

describe('Incident Response and DevOps', () => {
  /** Memory of one pod jumps in the middle of the time examined. */
  const monitoring: Monitoring = {
    connected: () => Promise.resolve({ metrics: true, logs: false }),
    metricNames: () => Promise.resolve(['container_memory_working_set_bytes']),
    series: ({ metric }, { from, to, step }) =>
      Promise.resolve({
        query: metric,
        series: [
          {
            labels: { namespace: 'shop', pod: 'web-abc-1' },
            points: Array.from({ length: Math.floor((to - from) / step) }, (_, i) => {
              const time = from + i * step;
              return [time, time < from + (to - from) * 0.75 ? 1 : 9] as [number, number];
            }),
          },
        ],
      }),
    logLabels: () => Promise.resolve([]),
    logLines: () => Promise.resolve({ query: '', lines: [] }),
  };
  const container = (state: object) => ({
    items: [
      {
        metadata: { name: 'web-abc-1', namespace: 'shop', labels: { app: 'web' } },
        spec: {
          nodeName: 'n1',
          containers: [{ name: 'web', resources: { limits: { memory: '1Gi' } } }],
        },
        status: {
          phase: 'Running',
          containerStatuses: [{ name: 'web', image: 'web:1', restartCount: 0, ...state }],
        },
      },
    ],
    complete: true,
  });
  const clusterWith = (state: object, asked: string[]): Cluster => ({
    connected: () => Promise.resolve(true),
    list: (kind, namespace) => {
      asked.push(namespace);
      return Promise.resolve(kind === 'pods' ? container(state) : { items: [], complete: true });
    },
    log: () => Promise.resolve(''),
  });
  const seen: Record<string, unknown>[] = [];
  const model: LanguageModel = {
    generate(request) {
      const { shape } = request.schema as unknown as { shape: object };
      const material = JSON.parse((request.messages[0] as { content: string }).content) as Record<
        string,
        unknown
      > & { evidence?: { id: string }[]; problems: { id: string }[] };
      let object: unknown;
      if ('metrics' in shape) {
        const metric = 'container_memory_working_set_bytes';
        const query = { metric, measure: 'value', combine: 'max', where: [], by: ['pod'] };
        object = { metrics: material.evidence ? [] : [query], logs: [] };
      } else if ('planAdvice' in shape) {
        const problems = material.problems.map(({ id }) => ({
          id,
          likelyCause: 'The memory limit is too low',
          fix: ['Raise the limit'],
          confirm: 'Compare use and limit',
        }));
        object = {
          summary: 'One pod runs out of memory.',
          problems,
          planAdvice: [],
          followUps: [],
        };
      } else {
        seen.push(material);
        const cause = {
          statement: 'The pod needs more memory',
          supports: [material.evidence![0]!.id],
          contradicts: [],
          recommendation: 'Raise the limit',
        };
        object = {
          summary: 'Memory rose.',
          impact: '',
          symptom: material.evidence![0]!.id,
          causes: [cause],
          unknowns: [],
          followUps: [],
        };
      }
      return Promise.resolve({
        text: '',
        object,
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 10,
        outputTokens: 10,
        costMicroUsd: 1,
      });
    },
  };
  const investigate = async (state: object) => {
    const asked: string[] = [];
    const reports = { read: () => Promise.reject(new Error('unused')), recent: async () => [] };
    const cluster = clusterWith(state, asked);
    const agents = createAgents({
      'incident-response': { monitoring, reports },
      devops: { cluster },
    });
    const incident = agents.get('incident-response')!;
    work([incident, agents.get('devops')!], model);
    const id = await r.start(incident, { description: 'The shop answers slowly' });
    const { run } = await r.waitFor(id, 'COMPLETED');
    return { id, asked, report: run.output as IncidentReport };
  };

  it('adds what DevOps finds in the cluster to the investigation', async () => {
    const { id, asked, report } = await investigate({
      ready: false,
      restartCount: 7,
      state: { waiting: { reason: 'CrashLoopBackOff' } },
      lastState: {
        terminated: { reason: 'OOMKilled', exitCode: 137, finishedAt: new Date().toISOString() },
      },
    });
    const [child] = await childrenOf(id);
    expect(new Set(asked)).toEqual(new Set(['shop']));
    expect(report.consulted).toMatchObject({
      executionId: child!.id,
      failure: null,
      problems: [{ resource: expect.stringContaining('web') as string }],
    });
    expect(report.consulted!.because.length).toBeGreaterThan(0);
    // The explanation is written with it, but it does not make a cause strong by itself.
    expect(seen.at(-1)).toHaveProperty('cluster');
    expect(report.causes[0]!.strength).toBe('weak');
    // Commands DevOps suggests stay in its own report.
    expect((child!.output as DevopsReport).cluster!.problems[0]!.fix).toEqual(['Raise the limit']);
    expect(JSON.stringify(report.consulted)).not.toContain('Raise the limit');
  });

  it('says so when the two disagree', async () => {
    const { report } = await investigate({
      ready: true,
      state: { running: { startedAt: '2026-01-01T00:00:00Z' } },
    });
    expect(report.consulted!.problems).toEqual([]);
    expect(report.unknowns.join()).toContain('DevOps found nothing broken there');
    expect(report.causes).toHaveLength(1);
  });
});
