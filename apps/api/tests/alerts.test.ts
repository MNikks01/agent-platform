import type { alertOverview } from '@platform/contracts';
import { schema, withContext } from '@platform/database';
import { and, eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, inject, it } from 'vitest';
import type { z } from 'zod';
import { startApp, type TestApp, type TestUser } from './harness.ts';

type Overview = z.output<typeof alertOverview>;

let t: TestApp;
let owner: TestUser;
let id: string;
let key: string;
const admin = new pg.Client(inject('adminUrl'));
beforeAll(async () => {
  await admin.connect();
  t = await startApp({ MAX_ACTIVE_RUNS: '100' });
  owner = await t.createUser('owner');
});
afterAll(async () => {
  await t.stop();
  await admin.end();
});
const makeKey = async (by = owner) => {
  const made = await by.call('POST', `/workspaces/${id}/alerts/key`);
  expect(made.statusCode, made.body).toBe(201);
  return made.json<{ data: { key: string } }>().data.key;
};
beforeEach(async () => {
  id = await t.createWorkspace(owner);
  key = await makeKey();
});

const send = (group: string, more: object = {}, token = key) =>
  t.app.inject({
    method: 'POST',
    url: '/api/v1/alerts/alertmanager',
    headers: { authorization: `Bearer ${token}` },
    payload: {
      version: '4',
      groupKey: group,
      status: 'firing',
      alerts: [
        {
          status: 'firing',
          labels: { alertname: 'HighErrorRate', service: group },
          annotations: { summary: 'Requests fail' },
          startsAt: new Date(Date.now() - 60_000).toISOString(),
          fingerprint: group,
        },
      ],
      ...more,
    },
  });
const started = (response: Awaited<ReturnType<typeof send>>) => {
  expect(response.statusCode, response.body).toBe(202);
  return response.json<{ data: { executionId: string | null } }>().data.executionId;
};
const overview = async () =>
  (await owner.call('GET', `/workspaces/${id}/alerts`)).json<{ data: Overview }>().data;
const runs = () =>
  withContext(t.db, { userId: owner.id, workspaceId: id }, (tx) =>
    tx.select().from(schema.agentExecution).where(eq(schema.agentExecution.workspaceId, id)),
  );

it('starts one run for an incident, however often it is reported', async () => {
  const first = started(await send('checkout'));
  expect(first).not.toBeNull();
  const together = await Promise.all([send('checkout'), send('checkout'), send('checkout')]);
  expect(together.map(started)).toEqual([first, first, first]);
  const [run, ...others] = await runs();
  expect(others).toEqual([]);
  expect(run).toMatchObject({ agentId: 'incident-response', initiatedBy: owner.id });
  expect(JSON.stringify(run!.input)).toContain('service=checkout');
  const { incidents, source } = await overview();
  expect(source).toMatchObject({ person: 'owner', works: true });
  expect(incidents).toMatchObject([
    { title: 'HighErrorRate', notifications: 4, executionId: first, resolvedAt: null },
  ]);
  const audit = await owner.call('GET', `/workspaces/${id}/audit-logs`);
  expect(audit.body).toContain('alerts.run_started');
});

it('starts one run when the first messages arrive together', async () => {
  const together = await Promise.all([send('cart'), send('cart'), send('cart')]);
  expect(new Set(together.map(started)).size).toBe(1);
  expect(await runs()).toHaveLength(1);
});

it('begins a new incident after the old one was resolved, or silent for a day', async () => {
  const first = started(await send('api'));
  expect(started(await send('api', { status: 'resolved' }))).toBeNull();
  expect(started(await send('unknown', { status: 'resolved' }))).toBeNull();
  const second = started(await send('api'));
  expect(second).not.toBe(first);
  await admin.query(
    `update alert_incident set last_at = now() - interval '25 hours' where workspace_id = $1`,
    [id],
  );
  expect(started(await send('api'))).not.toBe(second);
  expect((await overview()).incidents.map(({ resolvedAt }) => resolvedAt !== null)).toEqual([
    false,
    true,
    true,
  ]);
});

it('stops a storm of alerts from starting run after run, and says so', async () => {
  for (let i = 0; i < 10; i++) expect(started(await send(`g${i}`))).not.toBeNull();
  expect(started(await send('one too many'))).toBeNull();
  expect((await overview()).incidents[0]!.problem).toContain('10 runs in the last hour');
  await admin.query(
    `update agent_execution set created_at = now() - interval '2 hours' where workspace_id = $1`,
    [id],
  );
  // It still fires an hour later, so it gets its run.
  expect(started(await send('one too many'))).not.toBeNull();
});

it('refuses unknown, replaced and removed keys, and what is not an alert', async () => {
  expect((await send('x', {}, 'guess')).statusCode).toBe(401);
  const bare = await t.app.inject({ method: 'POST', url: '/api/v1/alerts/alertmanager' });
  expect(bare.statusCode).toBeGreaterThanOrEqual(400);
  expect((await send('x', { alerts: [] })).statusCode).toBe(400);
  const next = await makeKey();
  expect((await send('x')).statusCode).toBe(401);
  expect(started(await send('x', {}, next))).not.toBeNull();
  expect((await owner.call('DELETE', `/workspaces/${id}/alerts/key`)).statusCode).toBe(204);
  expect((await send('x', {}, next)).statusCode).toBe(401);
  const { rows } = await admin.query('select * from alert_source');
  expect(JSON.stringify(rows)).not.toContain(next);
});

it('lets only admins make a key, and starts nothing for a person who left', async () => {
  const engineer = await t.addMember(owner, id, 'ENGINEER');
  expect((await engineer.call('POST', `/workspaces/${id}/alerts/key`)).statusCode).toBe(403);
  const second = await t.addMember(owner, id, 'ADMIN');
  const theirs = await makeKey(second);
  await owner.call('DELETE', `/workspaces/${id}/members/${second.id}`);
  expect(started(await send('x', {}, theirs))).toBeNull();
  const { source, incidents } = await overview();
  expect(source!.works).toBe(false);
  expect(incidents[0]!.problem).toContain('may not start runs');
  expect(await runs()).toEqual([]);
});

it('says why nothing was started when the agent is turned off', async () => {
  await withContext(t.db, { userId: owner.id, workspaceId: id }, (tx) =>
    tx.insert(schema.agentSettings).values({
      workspaceId: id,
      agentId: 'incident-response',
      version: 1,
      enabled: false,
      changedBy: owner.id,
    }),
  );
  expect(started(await send('x'))).toBeNull();
  expect((await overview()).incidents[0]!.problem).toContain('turned off');
});

it('keeps incidents of one workspace from another, and goes with it', async () => {
  started(await send('mine'));
  const other = await t.createWorkspace(owner);
  const seen = await withContext(t.db, { userId: owner.id, workspaceId: other }, (tx) =>
    tx
      .select()
      .from(schema.alertIncident)
      .where(and(eq(schema.alertIncident.workspaceId, id))),
  );
  expect(seen).toEqual([]);
  await admin.query(
    'update agent_execution set status = $2, finished_at = now() where workspace_id = $1',
    [id, 'CANCELLED'],
  );
  const gone = await owner.call('DELETE', `/workspaces/${id}`, { name: 'Acme' });
  expect(gone.statusCode, gone.body).toBe(204);
  const { rows } = await admin.query('select 1 from alert_incident where workspace_id = $1', [id]);
  expect(rows).toEqual([]);
});
