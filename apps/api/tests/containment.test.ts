import { createMemberSessions } from '@platform/integrations';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type TestApp } from './harness.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.stop());

it('refuses ended sessions here, and nowhere else', async () => {
  const owner = await t.createUser('owner');
  const here = await t.createWorkspace(owner, 'Here');
  const member = await t.addMember(owner, here, 'ENGINEER');
  const theirs = await t.createWorkspace(member, 'Theirs');
  const started = await member.call('POST', `/workspaces/${here}/executions`, {
    agentId: 'diagnostic',
    input: { scenario: 'ok' },
  });
  expect(started.statusCode, started.body).toBe(201);
  const { id } = started.json<{ data: { id: string } }>().data;

  // A stream that is open while the sessions end.
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = t.app.server.address() as AddressInfo;
  const stream = await fetch(
    `http://127.0.0.1:${port}/api/v1/workspaces/${here}/executions/${id}/stream`,
    { headers: { cookie: member.cookie }, signal: AbortSignal.timeout(20_000) },
  );
  expect(stream.status).toBe(200);

  const context = {
    workspaceId: here,
    userId: owner.id,
    signal: new AbortController().signal,
    idempotencyKey: 'test',
  };
  await createMemberSessions(t.db).end(member.id, context);

  const refused = await member.call('GET', `/workspaces/${here}`);
  expect(refused.statusCode).toBe(401);
  expect(refused.body).toContain('Sign in again');
  expect((await member.call('GET', `/workspaces/${theirs}`)).statusCode).toBe(200);
  expect((await owner.call('GET', `/workspaces/${here}`)).statusCode).toBe(200);
  // No worker runs here, so nothing but the end of the session can end this stream.
  expect(await stream.text()).not.toContain('event: end');

  const { cookie } = await t.signIn(member.email);
  const again = await t.app.inject({ url: `/api/v1/workspaces/${here}`, headers: { cookie } });
  expect(again.statusCode).toBe(200);
});
