import { createAgents, evaluationResults } from '@platform/agents';
import { diagnosticAgent } from '@platform/agents/diagnostic';
import type {
  AgentEvaluations,
  AgentSettings,
  ExecutionEvent,
  Feedback,
  FeedbackSummary,
  PerformanceSummary,
} from '@platform/contracts';
import { createDatabase, schema, withContext } from '@platform/database';
import { createLogger } from '@platform/observability';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { startWorker } from '../../worker/src/worker.ts';
import { startApp, type TestApp, type TestUser } from './harness.ts';

let t: TestApp;
let owner: TestUser;
let workspaceId: string;
let origin: string;
let database: ReturnType<typeof createDatabase>;
const cleanup: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  const name = `runtime_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client(inject('adminUrl'));
  await admin.connect();
  await admin.query(`create database ${name} template runtime_template`);
  await admin.end();
  const url = new URL(inject('databaseUrl'));
  url.pathname = `/${name}`;
  const redisUrl = `${inject('redisUrl')}/3`;
  t = await startApp({ DATABASE_URL: url.href, REDIS_URL: redisUrl, MAX_ACTIVE_RUNS: '4' });
  database = createDatabase({ url: url.href, maxConnections: 5, onIdleError: () => {} });
  const worker = startWorker({
    db: database.db,
    redisUrl,
    agents: createAgents(),
    runs: [...createAgents().keys()],
    model: {
      generate: () => Promise.reject(new Error('This test has no model')),
      estimate: () => 0,
    },
    // Mail stays in the outbox, where the harness reads it.
    mailer: { send: () => Promise.reject(new Error('not sent in tests')) },
    log: createLogger('silent'),
    concurrency: 5,
    leaseMs: 2_000,
    release: 'test',
  });
  cleanup.push(
    () => worker.stop(),
    () => database.close(),
  );
  origin = await t.app.listen({ port: 0, host: '127.0.0.1' });
  owner = await t.createUser('owner');
  workspaceId = await t.createWorkspace(owner);
});
afterAll(async () => {
  for (const step of cleanup) await step();
  await t.stop();
});

interface Run {
  id: string;
  status: string;
  output: unknown;
  usage: { estimatedCostUsd: number | null };
}
const path = (rest = '') => `/workspaces/${workspaceId}/executions${rest}`;
const start = async (input: object, user = owner, headers = {}) =>
  t.app.inject({
    method: 'POST',
    url: `/api/v1${path()}`,
    headers: { cookie: user.cookie, ...headers },
    payload: { agentId: 'diagnostic', input },
  });
const startId = async (input: object) => {
  const response = await start(input);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ data: Run }>().data.id;
};
const waitFor = (id: string, status: string) =>
  vi.waitFor(
    async () => {
      const run = (await owner.call('GET', path(`/${id}`))).json<{ data: Run }>().data;
      expect(run.status).toBe(status);
      return run;
    },
    { timeout: 15_000 },
  );

/** Reads a stream over a real connection until it ends or `stopAfter` events have arrived. */
async function follow(id: string, lastEventId?: number, stopAfter = Infinity) {
  const response = await fetch(`${origin}/api/v1${path(`/${id}/stream`)}`, {
    headers: {
      cookie: owner.cookie,
      ...(lastEventId !== undefined && { 'last-event-id': String(lastEventId) }),
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  expect(response.headers.get('cache-control')).toContain('no-transform');
  const events: ExecutionEvent[] = [];
  let ended = false;
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body!) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop()!;
    for (const frame of frames) {
      if (frame.startsWith('event: end')) ended = true;
      const data = /^data: (.*)$/m.exec(frame)?.[1];
      if (frame.startsWith('id:')) events.push(JSON.parse(data!) as ExecutionEvent);
    }
    if (events.length >= stopAfter) break;
  }
  return { events: events.slice(0, stopAfter), ended };
}

describe('agents and runs', () => {
  it('lists agents with their input schema, tools and limits', async () => {
    const [agent] = (await owner.call('GET', '/agents')).json<{ data: object[] }>().data;
    expect(agent).toMatchObject({
      id: 'diagnostic',
      inputSchema: { type: 'object', required: ['scenario'] },
      limits: { maxSteps: diagnosticAgent.limits.maxSteps },
    });
    expect(agent).toMatchObject({ defaultMode: 'CONTROLLED' });
    expect(agent).toHaveProperty('tools.1.effect', 'changes');
    // People see for each agent what it is for, and where its limits are.
    for (const { id, isFor, isNotFor } of createAgents().values()) {
      expect(isFor.length, id).toBeGreaterThan(0);
      expect(isNotFor.length, id).toBeGreaterThan(0);
    }
  });

  it('lets admins set an agent, one version after the other', async () => {
    const url = `/workspaces/${workspaceId}/agent-settings`;
    const change = {
      version: 0,
      enabled: false,
      mode: 'ADVISORY',
      model: null,
      maxTokens: 5_000,
      maxMinutes: null,
      maxCostUsd: 0.5,
    };
    const engineer = await t.addMember(owner, workspaceId, 'ENGINEER');
    expect((await engineer.call('PUT', `${url}/devops`, change)).statusCode).toBe(403);
    const stranger = await t.createUser('stranger');
    expect((await stranger.call('GET', url)).statusCode).toBe(404);
    expect((await owner.call('PUT', `${url}/nobody`, change)).statusCode).toBe(404);
    const bad = await owner.call('PUT', `${url}/devops`, { ...change, model: 'no provider' });
    expect(bad.statusCode).toBe(400);
    const unheardOf = await owner.call('PUT', `${url}/devops`, { ...change, mode: 'FREE' });
    expect(unheardOf.statusCode).toBe(400);

    // Two people save at once: one wins, the other learns of it.
    const both = await Promise.all([1, 2].map(() => owner.call('PUT', `${url}/devops`, change)));
    expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    const read = await engineer.call('GET', url);
    const { data } = read.json<{ data: AgentSettings[] }>();
    expect(data).toHaveLength(createAgents().size);
    expect(data.find(({ agentId }) => agentId === 'devops')).toMatchObject({
      version: 1,
      enabled: false,
      mode: 'ADVISORY',
      maxTokens: 5_000,
      maxCostUsd: 0.5,
    });

    // Where nothing was set, no agent but the diagnostic one may change anything.
    expect(data.filter(({ mode }) => mode === 'CONTROLLED').map(({ agentId }) => agentId)).toEqual([
      'diagnostic',
    ]);

    const refused = await owner.call('POST', path(), { agentId: 'devops', input: {} });
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain('turned off');
    const log = await owner.call('GET', `/workspaces/${workspaceId}/audit-logs`);
    expect(log.body).toContain('agent.settings_changed');
    const again = { ...change, version: 1, enabled: true };
    expect((await owner.call('PUT', `${url}/devops`, again)).statusCode).toBe(200);
  });

  it('shows how the agents did in their evaluations, to people who are signed in', async () => {
    const { data } = (await owner.call('GET', '/evaluations')).json<{ data: AgentEvaluations[] }>();
    expect(data.map(({ agentId }) => agentId)).toEqual(
      [...createAgents().keys()].filter((id) => id !== 'diagnostic'),
    );
    // Every kept result belongs to an agent that exists, and the newest comes first.
    expect(data.flatMap(({ runs }) => runs)).toHaveLength(evaluationResults.length);
    for (const { runs } of data) {
      const times = runs.map(({ finishedAt }) => finishedAt);
      expect(times).toEqual(times.toSorted().toReversed());
    }
    const stranger = await t.app.inject({ url: '/api/v1/evaluations' });
    expect(stranger.statusCode).toBe(401);
  });

  it('runs an agent and reports the result', async () => {
    const run = await waitFor(await startId({ scenario: 'ok' }), 'COMPLETED');
    expect(run.output).toEqual({ notes: ['hello 1', 'hello 2', 'hello 3'] });
    expect(run.usage.estimatedCostUsd).toBe(0);
    const list = await owner.call('GET', `${path()}?status=COMPLETED&limit=1`);
    expect(list.json<{ data: Run[] }>().data).toHaveLength(1);
    const usage = await owner.call('GET', `/workspaces/${workspaceId}/usage`);
    expect(usage.json()).toMatchObject({ data: { models: [], executions: { TIMED_OUT: 0 } } });
  });

  it('refuses unknown agents and bad input before creating a run', async () => {
    const bad = await start({ scenario: 'nope' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain('scenario');
    const unknown = await owner.call('POST', path(), { agentId: 'nope', input: {} });
    expect(unknown.statusCode).toBe(404);
  });

  it('starts one run for one idempotency key', async () => {
    const headers = { 'idempotency-key': randomUUID() };
    const all = await Promise.all(
      Array.from({ length: 5 }, () => start({ scenario: 'ok' }, owner, headers)),
    );
    expect(new Set(all.map((r) => r.json<{ data: Run }>().data.id)).size).toBe(1);
    expect(all.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 201]);
    expect((await start({ scenario: 'fail' }, owner, headers)).statusCode).toBe(409);
  });

  it('caps the active runs of a workspace', async () => {
    await vi.waitFor(async () => {
      // Runs of earlier tests count too, also while they are still queued.
      for (const status of ['QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL']) {
        const active = await owner.call('GET', `${path()}?status=${status}`);
        expect(active.json<{ data: Run[] }>().data).toEqual([]);
      }
    }, 15_000);
    const all = await Promise.all(
      Array.from({ length: 7 }, () => start({ scenario: 'ok', delayMs: 2_000 })),
    );
    const started = all.filter((r) => r.statusCode === 201);
    expect(started).toHaveLength(4);
    expect(all.filter((r) => r.statusCode === 409)).toHaveLength(3);
    for (const response of started) {
      const { id } = response.json<{ data: Run }>().data;
      expect((await owner.call('POST', path(`/${id}/cancel`))).statusCode).toBe(202);
      await waitFor(id, 'CANCELLED');
    }
  });
});

describe('event stream', () => {
  it('follows a run live to its end', async () => {
    const id = await startId({ scenario: 'ok', delayMs: 200 });
    const { events, ended } = await follow(id);
    expect(ended).toBe(true);
    expect(events.map((event) => event.sequence)).toEqual(events.map((_, i) => i + 1));
    expect(events.at(-1)?.type).toBe('execution.completed');
  });

  it('continues after a dropped connection with nothing lost or repeated', async () => {
    const id = await startId({ scenario: 'ok', delayMs: 200, steps: 4 });
    const before = await follow(id, undefined, 5);
    const after = await follow(id, before.events.at(-1)!.sequence);
    const whole = await follow(id);
    expect([...before.events, ...after.events]).toEqual(whole.events);
    const listed = await owner.call('GET', path(`/${id}/events?after=3`));
    expect(listed.json<{ data: unknown[] }>().data).toEqual(whole.events.slice(3));
  });

  it('ends when the reader loses access', async () => {
    const viewer = await t.addMember(owner, workspaceId, 'VIEWER');
    const id = await startId({ scenario: 'approval' });
    await waitFor(id, 'WAITING_FOR_APPROVAL');
    const response = await fetch(`${origin}/api/v1${path(`/${id}/stream`)}`, {
      headers: { cookie: viewer.cookie },
    });
    await owner.call('DELETE', `/workspaces/${workspaceId}/members/${viewer.id}`);
    expect(await response.text()).not.toContain('event: end');
    await owner.call('POST', path(`/${id}/cancel`));
  });
});

describe('approvals', () => {
  it('shows a person the exact operation and resumes on approval', async () => {
    const id = await startId({ scenario: 'approval', note: 'careful' });
    await waitFor(id, 'WAITING_FOR_APPROVAL');
    const pending = await owner.call(
      'GET',
      `/workspaces/${workspaceId}/approvals?status=PENDING&executionId=${id}`,
    );
    const [request] = pending.json<{ data: { id: string }[] }>().data;
    expect(request).toMatchObject({
      tool: 'diagnostic.guarded',
      risk: 'high',
      parameters: { note: 'careful' },
    });
    const decision = `/workspaces/${workspaceId}/approvals/${request!.id}/decision`;
    const engineer = await t.addMember(owner, workspaceId, 'ENGINEER');
    expect((await engineer.call('POST', decision, { decision: 'approve' })).statusCode).toBe(403);
    expect((await owner.call('POST', decision, { decision: 'approve' })).statusCode).toBe(200);
    expect((await waitFor(id, 'COMPLETED')).output).toEqual({ notes: ['careful', 'careful'] });
    expect((await owner.call('POST', decision, { decision: 'reject' })).statusCode).toBe(409);
  });
});

it('sums up how runs, tools and approvals went, without agents the reader may not see', async () => {
  const user = await t.createUser('measured');
  const id = await t.createWorkspace(user);
  const own = `/workspaces/${id}`;
  const summary = async (reader = user, filter = '') => {
    const response = await reader.call('GET', `${own}/performance?days=1${filter}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ data: PerformanceSummary }>().data;
  };
  expect(await summary()).toMatchObject({
    agents: [],
    failures: [],
    tools: [],
    approvals: { approved: 0, medianDecisionMs: null },
    models: [],
    filters: { agents: [], providers: [] },
  });
  const run = async (input: object, agentId = 'diagnostic') => {
    const response = await user.call('POST', `${own}/executions`, { agentId, input });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ data: Run }>().data.id;
  };
  const until = (run: string, statuses: string[]) =>
    vi.waitFor(async () => {
      const response = await user.call('GET', `${own}/executions/${run}`);
      expect(statuses).toContain(response.json<{ data: Run }>().data.status);
    }, 15_000);
  await until(await run({ scenario: 'ok', delayMs: 200 }), ['COMPLETED']);
  await until(await run({ scenario: 'loop' }), ['FAILED']);
  const latest = await run({ scenario: 'loop' });
  await until(latest, ['FAILED']);
  // Without connections it fails at once.
  await until(await run({}, 'security-analyst'), ['FAILED']);
  const asking = await run({ scenario: 'approval' });
  await until(asking, ['WAITING_FOR_APPROVAL']);
  const pending = await user.call('GET', `${own}/approvals?status=PENDING`);
  const [request] = pending.json<{ data: { id: string }[] }>().data;
  await user.call('POST', `${own}/approvals/${request!.id}/decision`, { decision: 'reject' });
  await until(asking, ['COMPLETED', 'FAILED']);
  const model = { scenario: 'model', model: 'openrouter/made-up' };
  await until(await run(model), ['FAILED']);

  const all = await summary();
  const diagnostic = all.agents.find(({ agentId }) => agentId === 'diagnostic')!;
  expect(diagnostic.cancelled).toBe(0);
  expect(diagnostic.completed + diagnostic.failed).toBe(5);
  expect(diagnostic.medianMs).toBeGreaterThan(0);
  expect(diagnostic.averageMs).toBeGreaterThan(0);
  expect(diagnostic.p95Ms).toBeGreaterThanOrEqual(diagnostic.medianMs!);
  expect(diagnostic.p99Ms).toBeGreaterThanOrEqual(diagnostic.p95Ms!);
  expect(diagnostic.medianQueueMs).toBeGreaterThanOrEqual(0);
  const loop = all.failures.find(({ code }) => code === 'STEP_LIMIT');
  expect(loop).toMatchObject({ agentId: 'diagnostic', runs: 2, executionId: latest });
  expect(all.failures.some(({ agentId }) => agentId === 'security-analyst')).toBe(true);
  expect(all.tools.length).toBeGreaterThan(0);
  expect(all.approvals).toMatchObject({ approved: 0, rejected: 1, pending: 0 });
  expect(all.approvals.medianDecisionMs).toBeGreaterThan(0);
  expect(all.hidden).toBe(false);
  // The rejected call was not carried out, so it is no failure of the tool.
  const guarded = all.tools.find(({ tool }) => tool === 'diagnostic.guarded');
  expect(guarded).toMatchObject({ calls: 0, failed: 0, refused: 1, medianMs: null });
  expect(all.models).toEqual([
    {
      model: 'openrouter/made-up',
      calls: 1,
      failed: 1,
      error: 'MODEL_NO_ANSWER',
      medianMs: null,
      p95Ms: null,
    },
  ]);
  expect(diagnostic.costPerCompletedUsd).toBe(0);
  expect(all.filters).toEqual({
    agents: ['diagnostic', 'security-analyst'],
    providers: ['openrouter'],
  });
  const ready = { agentId: 'diagnostic', workers: 1, places: 5, queued: 0, running: 0, lost: 0 };
  await vi.waitFor(async () =>
    expect((await summary()).now).toContainEqual(expect.objectContaining(ready)),
  );

  const asked = await summary(user, '&provider=openrouter');
  expect(asked.agents).toMatchObject([{ agentId: 'diagnostic', completed: 0, failed: 1 }]);
  expect(asked.agents[0]!.costPerCompletedUsd).toBeNull();
  expect(asked.approvals.rejected).toBe(0);
  expect(asked.filters).toEqual(all.filters);
  expect((await summary(user, '&provider=anthropic')).agents).toEqual([]);
  const one = await summary(user, '&agentId=security-analyst');
  expect(one.agents.map(({ agentId }) => agentId)).toEqual(['security-analyst']);
  expect(one.now.map(({ agentId }) => agentId)).toEqual(['security-analyst']);

  const seen = await summary(await t.addMember(user, id, 'VIEWER'));
  expect(JSON.stringify(seen)).not.toContain('security-analyst');
  expect(seen.hidden).toBe(true);
  const guest = await t.addMember(user, id, 'VIEWER');
  expect((await summary(guest, '&agentId=security-analyst')).failures).toEqual([]);
});

it('keeps one rating for each person and report, and sums them up by version', async () => {
  const user = await t.createUser('rater');
  const id = await t.createWorkspace(user);
  const own = `/workspaces/${id}`;
  const viewer = await t.addMember(user, id, 'VIEWER');
  const run = async (scenario: string) => {
    const response = await user.call('POST', `${own}/executions`, {
      agentId: 'diagnostic',
      input: { scenario },
    });
    return response.json<{ data: Run }>().data.id;
  };
  const [good, bad] = [await run('ok'), await run('fail')];
  for (const [run, status] of [
    [good, 'COMPLETED'],
    [bad, 'FAILED'],
  ] as const) {
    await vi.waitFor(async () => {
      const response = await user.call('GET', `${own}/executions/${run}`);
      expect(response.json<{ data: Run }>().data.status).toBe(status);
    }, 15_000);
  }
  const rate = async (from: TestUser, run: string, more: object = {}) =>
    (
      await from.call('PUT', `${own}/executions/${run}/feedback`, {
        helpful: true,
        accuracy: null,
        evidence: null,
        problems: [],
        comment: '',
        ...more,
      })
    ).statusCode;
  const summary = async (reader = user, query = '') =>
    (await reader.call('GET', `${own}/feedback${query}`)).json<{ data: FeedbackSummary }>().data;
  expect(await summary()).toMatchObject({
    versions: [{ agentId: 'diagnostic', reports: 1, ratings: 0, averageAccuracy: null }],
    newest: [],
  });

  // A failed run has no report. Neither a made-up run nor a made-up problem counts.
  expect(await rate(user, bad)).toBe(409);
  expect(await rate(user, randomUUID())).toBe(404);
  for (const wrong of [{ accuracy: 6 }, { problems: ['OTHER'] }, { agentId: 'devops' }]) {
    expect(await rate(user, good, wrong)).toBe(400);
  }
  const problems = ['WRONG_FINDING', 'WRONG_FINDING', 'UNCLEAR'];
  expect(await rate(user, good, { accuracy: 5 })).toBe(204);
  // Rating again replaces the own rating only.
  expect(await rate(user, good, { helpful: false, accuracy: 2, problems })).toBe(204);
  expect(await rate(viewer, good, { accuracy: 5, evidence: 4, problems: ['UNCLEAR'] })).toBe(204);
  const given = await viewer.call('GET', `${own}/executions/${good}/feedback`);
  expect(given.json<{ data: Feedback[] }>().data).toMatchObject([
    { mine: true, helpful: true },
    { mine: false, helpful: false, problems: ['WRONG_FINDING', 'UNCLEAR'] },
  ]);
  const all = await summary();
  expect(all.versions).toEqual([
    {
      agentId: 'diagnostic',
      agentVersion: diagnosticAgent.version,
      reports: 1,
      ratings: 2,
      helpful: 1,
      averageAccuracy: 3.5,
      averageEvidence: 4,
      problems: [
        { problem: 'UNCLEAR', ratings: 2 },
        { problem: 'WRONG_FINDING', ratings: 1 },
      ],
    },
  ]);
  expect(all.newest).toHaveLength(2);
  expect((await summary(user, '?agentId=devops')).versions).toEqual([]);

  // Ratings of an agent that a role may not see stay hidden from it, here with a run made for this.
  await withContext(database.db, { userId: user.id, workspaceId: id }, async (tx) => {
    const [row] = await tx
      .insert(schema.agentExecution)
      .values({
        workspaceId: id,
        initiatedBy: user.id,
        agentId: 'security-analyst',
        agentVersion: '1',
        input: {},
        currentStep: 'done',
        state: {},
        requestHash: 'x',
        status: 'COMPLETED',
        finishedAt: new Date(),
      })
      .returning();
    await tx.insert(schema.feedback).values({
      workspaceId: id,
      executionId: row!.id,
      userId: user.id,
      agentId: 'security-analyst',
      agentVersion: '1',
      helpful: true,
      problems: [],
      comment: 'secret finding',
    });
    // Nobody writes in the name of another, whatever the code does.
    await expect(
      tx.transaction((inner) =>
        inner.insert(schema.feedback).values({
          workspaceId: id,
          executionId: row!.id,
          userId: viewer.id,
          agentId: 'security-analyst',
          agentVersion: '1',
          helpful: true,
          problems: [],
          comment: '',
        }),
      ),
    ).rejects.toThrow();
  });
  expect(JSON.stringify(await summary())).toContain('secret finding');
  expect(JSON.stringify(await summary(viewer))).not.toContain('security-analyst');
  const exported = await user.call('GET', `${own}/export`);
  expect(exported.body).toContain('secret finding');
});

it('exports everything a workspace holds, whole and without secrets', async () => {
  const user = await t.createUser('leaving');
  const id = await t.createWorkspace(user, 'Leaving');
  const other = await t.createWorkspace(user, 'Staying');
  await user.call('PUT', `/workspaces/${id}/integrations/loki`, {
    url: 'https://logs.example.com',
    credential: { type: 'bearer', token: 'a-token-nobody-may-see' },
  });
  const invited: [string, string][] = [
    [id, 'x@example.com'],
    [other, 'elsewhere@example.com'],
  ];
  for (const [workspace, email] of invited) {
    await user.call('POST', `/workspaces/${workspace}/invitations`, { email, role: 'VIEWER' });
  }
  const started = await user.call('POST', `/workspaces/${id}/executions`, {
    agentId: 'diagnostic',
    input: { scenario: 'ok' },
  });
  const run = started.json<{ data: Run }>().data.id;
  await vi.waitFor(async () => {
    const response = await user.call('GET', `/workspaces/${id}/executions/${run}`);
    expect(response.json<{ data: Run }>().data.status).toBe('COMPLETED');
  }, 15_000);
  // More than two batches, written at the same moment.
  await withContext(database.db, { userId: user.id, workspaceId: id }, (tx) =>
    tx.insert(schema.auditLog).values(
      Array.from({ length: 250 }, (_, i) => ({
        workspaceId: id,
        actorUserId: user.id,
        action: 'test',
        targetType: 'test',
        targetId: String(i),
        requestId: 'test',
      })),
    ),
  );

  const response = await user.call('GET', `/workspaces/${id}/export`);
  expect(response.statusCode).toBe(200);
  expect(response.headers['content-disposition']).toMatch(/^attachment; filename="workspace-/);
  const lines = response.body
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as { type: string; data: Record<string, unknown> });
  const of = (type: string) => lines.filter((line) => line.type === type).map(({ data }) => data);
  expect(of('workspace')).toMatchObject([{ id, name: 'Leaving' }]);
  expect(of('member')).toMatchObject([{ email: user.email, role: 'OWNER' }]);
  expect(of('integration')).toMatchObject([{ kind: 'loki', url: 'https://logs.example.com' }]);
  expect(of('run')).toMatchObject([{ id: run, status: 'COMPLETED' }]);
  const events = of('run_event').map(({ sequence }) => sequence);
  expect(events.length).toBeGreaterThan(3);
  expect(events).toEqual(events.map((_, i) => i + 1));
  const tests = of('audit_entry').filter(({ action }) => action === 'test');
  expect(tests).toHaveLength(250);
  expect(new Set(tests.map(({ targetId }) => targetId)).size).toBe(250);
  expect(of('audit_entry').some(({ action }) => action === 'workspace.exported')).toBe(true);
  expect(lines.at(-1)!.type).toBe('end');
  const { rows, sha256 } = lines.at(-1)!.data as { rows: Record<string, number>; sha256: string };
  const before = response.body.slice(0, response.body.lastIndexOf('\n{') + 1);
  expect(createHash('sha256').update(before).digest('hex')).toBe(sha256);
  await vi.waitFor(async () => {
    const log = await user.call('GET', `/workspaces/${id}/audit-logs`);
    expect(log.json<{ data: object[] }>().data[0]).toMatchObject({
      action: 'workspace.export_finished',
      metadata: { sha256 },
    });
  });
  for (const [type, total] of Object.entries(rows)) expect(of(type), type).toHaveLength(total);
  for (const secret of ['a-token-nobody-may-see', 'sealedCredential', 'tokenHash', 'elsewhere@']) {
    expect(response.body.includes(secret), secret).toBe(false);
  }
});

describe('an export that takes long', () => {
  /** Larger than what fits on the way, so the export has to wait for its reader. */
  const large = async () => {
    const user = await t.createUser('slow');
    const id = await t.createWorkspace(user, 'Large');
    const write = (count: number, text: string) =>
      withContext(database.db, { userId: user.id, workspaceId: id }, (tx) =>
        tx.insert(schema.auditLog).values(
          Array.from({ length: count }, () => ({
            workspaceId: id,
            actorUserId: user.id,
            action: 'test',
            targetType: 'test',
            targetId: 'x',
            requestId: 'test',
            metadata: { text },
          })),
        ),
      );
    await write(1_000, 'x'.repeat(20_000));
    const abort = new AbortController();
    const response = await fetch(`${origin}/api/v1/workspaces/${id}/export`, {
      headers: { cookie: user.cookie },
      signal: abort.signal,
    });
    expect(response.status).toBe(200);
    return { user, id, write, response, abort };
  };
  const actions = async ({ user, id }: Awaited<ReturnType<typeof large>>) =>
    (await user.call('GET', `/workspaces/${id}/audit-logs?limit=10`))
      .json<{ data: { action: string }[] }>()
      .data.map(({ action }) => action);

  it('shows one moment, and only one runs at a time', async () => {
    const started = await large();
    await started.write(1, 'written later');
    const second = await started.user.call('GET', `/workspaces/${started.id}/export`);
    expect(second.statusCode, second.body).toBe(409);
    const text = await started.response.text();
    expect(text).not.toContain('written later');
    expect(text.trimEnd().split('\n').at(-1)).toContain('"type":"end"');
    await vi.waitFor(async () =>
      expect(await actions(started)).toContain('workspace.export_finished'),
    );
    expect((await started.user.call('GET', `/workspaces/${started.id}/export`)).statusCode).toBe(
      200,
    );
  });

  it('does not record a file as received when the connection broke', async () => {
    const started = await large();
    started.abort.abort();
    // The lock is free again once the export has given up.
    await vi.waitFor(async () => {
      const again = await started.user.call('GET', `/workspaces/${started.id}/export`);
      expect(again.statusCode).toBe(200);
    }, 10_000);
    const found = await actions(started);
    const finished = found.filter((action) => action === 'workspace.export_finished');
    expect(finished.length).toBeLessThanOrEqual(1);
    expect(found.filter((action) => action === 'workspace.exported').length).toBeGreaterThan(1);
  });
});

it('keeps runs, events and approvals inside their workspace and roles', async () => {
  const id = await startId({ scenario: 'approval' });
  await waitFor(id, 'WAITING_FOR_APPROVAL');
  const approvals = await owner.call(
    'GET',
    `/workspaces/${workspaceId}/approvals?executionId=${id}`,
  );
  const approvalId = approvals.json<{ data: { id: string }[] }>().data[0]!.id;

  const stranger = await t.createUser('stranger');
  const theirs = await t.createWorkspace(stranger, 'Other');
  for (const workspace of [workspaceId, theirs]) {
    const base = `/workspaces/${workspace}`;
    for (const [method, url, body] of [
      ['GET', `${base}/executions/${id}`],
      ['GET', `${base}/executions/${id}/events`],
      ['GET', `${base}/executions/${id}/stream`],
      ['POST', `${base}/executions/${id}/cancel`],
      ['POST', `${base}/approvals/${approvalId}/decision`, { decision: 'approve' }],
    ] as const) {
      expect((await stranger.call(method, url, body)).statusCode, `${method} ${url}`).toBe(404);
    }
  }
  const viewer = await t.addMember(owner, workspaceId, 'VIEWER');
  expect((await viewer.call('GET', path(`/${id}`))).statusCode).toBe(200);
  expect((await start({ scenario: 'ok' }, viewer)).statusCode).toBe(403);
  expect((await viewer.call('POST', path(`/${id}/cancel`))).statusCode).toBe(403);
  await owner.call('POST', path(`/${id}/cancel`));
});

describe('an agent whose results not everyone may see', () => {
  it('is out of reach for roles that may not read the audit log', async () => {
    const analyst = await t.addMember(owner, workspaceId, 'SECURITY_ANALYST');
    const others = [
      await t.addMember(owner, workspaceId, 'ENGINEER'),
      await t.addMember(owner, workspaceId, 'VIEWER'),
    ];
    const body = { agentId: 'security-analyst', input: {} };
    const started = await analyst.call('POST', path(), body);
    expect(started.statusCode, started.body).toBe(201);
    const { id } = started.json<{ data: Run }>().data;
    expect((await analyst.call('GET', path(`/${id}`))).statusCode).toBe(200);
    expect((await owner.call('GET', path())).body).toContain(id);

    for (const user of others) {
      expect((await user.call('POST', path(), body)).statusCode).toBe(403);
      expect((await user.call('GET', path('?limit=100'))).body).not.toContain(id);
      for (const [method, rest] of [
        ['GET', ''],
        ['GET', '/events'],
        ['GET', '/stream'],
      ] as const) {
        expect((await user.call(method, path(`/${id}${rest}`))).statusCode, rest).toBe(404);
      }
    }
    const [engineer] = others;
    expect((await engineer!.call('POST', path(`/${id}/cancel`))).statusCode).toBe(404);

    // What such a run asks approval for shows its parameters, so that is hidden too.
    await withContext(database.db, { workspaceId, userId: owner.id }, async (tx) => {
      const call = { workspaceId, executionId: id, tool: 'logs.read', target: 'auth-logs' };
      const [asked] = await tx
        .insert(schema.toolExecution)
        .values({
          ...call,
          callKey: 'hidden',
          toolVersion: '1',
          status: 'PENDING_APPROVAL',
          operationHash: 'hash',
          input: {},
        })
        .returning();
      await tx.insert(schema.approval).values({
        ...call,
        toolExecutionId: asked!.id,
        requiredPermission: 'audit:read',
        risk: 'high',
        parameters: {},
        operationHash: 'hash',
        agentReason: 'test',
        expectedImpact: 'none',
        requestedBy: analyst.id,
        expiresAt: new Date(Date.now() + 60_000),
      });
    });
    const approvals = `/workspaces/${workspaceId}/approvals?limit=100`;
    expect((await analyst.call('GET', approvals)).body).toContain(id);
    for (const user of others) {
      const seen = await user.call('GET', approvals);
      expect(seen.statusCode).toBe(200);
      expect(seen.body).not.toContain(id);
    }
  });
});

describe('usage', () => {
  interface Usage {
    agents: {
      agentId: string | null;
      runs: number;
      failed: number;
      estimatedCostUsd: number | null;
    }[];
    models: { calls: number; unanswered: number; outputTokens: number }[];
    days: { day: string; runs: number; failed: number; estimatedCostUsd: number }[];
    executions: Record<string, number>;
    spentThisMonthUsd: number;
  }
  it('adds up by agent and day, and does not name agents a role may not see', async () => {
    const user = await t.createUser('counter');
    const id = await t.createWorkspace(user);
    const own = `/workspaces/${id}`;
    const context = { workspaceId: id, userId: user.id };
    const empty = await user.call('GET', `${own}/usage?days=7`);
    const nothing = empty.json<{ data: Usage }>().data;
    expect(nothing).toMatchObject({ agents: [], spentThisMonthUsd: 0 });
    expect(nothing.days).toHaveLength(7);

    const runs = await withContext(database.db, context, async (tx) => {
      const make = (agentId: string, status: 'COMPLETED' | 'FAILED') => ({
        workspaceId: id,
        initiatedBy: user.id,
        agentId,
        agentVersion: '1',
        status,
        input: {},
        currentStep: 'x',
        state: {},
        requestHash: 'x',
      });
      const made = await tx
        .insert(schema.agentExecution)
        .values([
          make('deep-research', 'COMPLETED'),
          make('deep-research', 'FAILED'),
          make('security-analyst', 'COMPLETED'),
        ])
        .returning({ id: schema.agentExecution.id });
      const call = (index: number, costMicroUsd: number | null) => ({
        workspaceId: id,
        executionId: made[index]!.id,
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd,
      });
      await tx
        .insert(schema.usageRecord)
        .values([call(0, 500_000), { ...call(1, 250_000), isEstimate: true }, call(2, null)]);
      return made;
    });
    expect(runs).toHaveLength(3);

    const usageFor = async (reader: TestUser) =>
      (await reader.call('GET', `${own}/usage?days=2`)).json<{ data: Usage }>().data;
    const seen = await usageFor(user);
    expect(seen.agents).toMatchObject([
      { agentId: 'deep-research', runs: 2, completed: 1, failed: 1, estimatedCostUsd: 0.75 },
      { agentId: 'security-analyst', runs: 1, failed: 0, estimatedCostUsd: null },
    ]);
    expect(seen.days).toMatchObject([{ runs: 0 }, { runs: 3, failed: 1, estimatedCostUsd: 0.75 }]);
    expect(seen.days[1]!.day).toBe(new Date().toISOString().slice(0, 10));
    expect(seen.spentThisMonthUsd).toBe(0.75);
    expect(seen.models).toMatchObject([{ calls: 3, unanswered: 1, outputTokens: 2 }]);

    const viewer = await t.addMember(user, id, 'VIEWER');
    const partly = await usageFor(viewer);
    expect(partly.agents.map(({ agentId }) => agentId)).toEqual(['deep-research', null]);
    expect(JSON.stringify(partly)).not.toContain('security');
    const filtered = await user.call(
      'GET',
      `${own}/executions?agentId=deep-research&status=FAILED`,
    );
    expect(filtered.json<{ data: Run[] }>().data).toHaveLength(1);
    const audit = await user.call('GET', `${own}/audit-logs`);
    expect(audit.json<{ data: { actorName: string }[] }>().data[0]!.actorName).toBeTruthy();
  });
});
