import { createSecurityAgent } from '@platform/agents/security-analyst';
import type { Role, SecurityReport } from '@platform/contracts';
import { schema, withContext } from '@platform/database';
import { createMemberSessions } from '@platform/integrations';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startRuntime, type Runtime } from './harness.ts';

const { agentSettings, session, user, workspaceMember } = schema;
let r: Runtime;
beforeAll(async () => {
  r = await startRuntime(9);
});
afterAll(() => r.stop());

const agent = () => createSecurityAgent({ sessions: createMemberSessions(r.db) });
type Person = Awaited<ReturnType<Runtime['addMember']>>;
const signIn = (userId: string, createdAt = new Date(Date.now() - 60_000)) =>
  r.db.insert(session).values({
    userId,
    createdAt,
    token: randomUUID(),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
async function member(role: Role) {
  const person = await r.addMember(role);
  await signIn(person.userId);
  const [found] = await r.db.select().from(user).where(eq(user.id, person.userId));
  return { ...person, email: found!.email };
}
const ask = (email: string, by: Person = r.owner) =>
  r.start(agent(), agent().input.parse({ endSessionsOf: email }), by);
const resultOf = async (id: string) =>
  ((await r.waitFor(id, 'COMPLETED')).run.output as SecurityReport).containment!;

it('ends the sessions after approval, and checks that none gets in', async () => {
  const worker = r.worker([agent()]);
  const target = await member('ENGINEER');
  // The mode that every workspace starts with changes nothing.
  expect(await resultOf(await ask(target.email))).toMatchObject({ outcome: 'not_done' });

  await withContext(r.db, r.owner, (tx) =>
    tx.insert(agentSettings).values({
      workspaceId: r.owner.workspaceId,
      agentId: 'security-analyst',
      version: 1,
      enabled: true,
      mode: 'CONTROLLED',
      changedBy: r.owner.userId,
    }),
  );
  const sessions = createMemberSessions(r.db);
  const context = { ...r.owner, signal: new AbortController().signal };
  const openNow = async () => (await sessions.find(target.email, context))!.open;

  const rejected = await ask(target.email);
  const first = await r.waitFor(rejected, 'WAITING_FOR_APPROVAL');
  expect(first.approvals[0]).toMatchObject({ target: target.email, risk: 'high' });
  await r.decide(first.approvals[0]!.id, 'reject');
  expect(await resultOf(rejected)).toMatchObject({ outcome: 'not_done', at: null });
  expect(await openNow()).toBe(1);

  const id = await ask(target.email.toUpperCase());
  const { approvals } = await r.waitFor(id, 'WAITING_FOR_APPROVAL');
  // Whoever took the account over signs in again while people decide.
  await signIn(target.userId, new Date());
  await r.decide(approvals[0]!.id, 'approve');
  expect(await resultOf(id)).toMatchObject({ outcome: 'done' });
  expect(await openNow()).toBe(0);
  await worker.stop();
});

it('does it once for one call, and lets a new sign-in stay', async () => {
  const sessions = createMemberSessions(r.db);
  const target = await member('VIEWER');
  const call = (idempotencyKey: string) => ({
    ...r.owner,
    signal: new AbortController().signal,
    idempotencyKey,
  });
  const { at } = await sessions.end(target.userId, call('one'));
  await signIn(target.userId, new Date(Date.parse(at) + 1_000));
  expect(await sessions.end(target.userId, call('one'))).toEqual({ at });
  expect(await sessions.find(target.email, call('x'))).toMatchObject({ open: 1 });
  await sessions.end(target.userId, call('two'));
  // Its clock was ahead, and it ended all the same.
  expect(await sessions.find(target.email, call('x'))).toMatchObject({ open: 0, oldest: null });
});

it('knows only members, and lets only owners act on owners', async () => {
  const worker = r.worker([agent()]);
  const unknown = await r.waitFor(await ask('nobody@example.com'), 'FAILED');
  expect(unknown.run.error).toMatchObject({ code: 'MEMBER_NOT_FOUND' });

  // Somebody who has an account, but not in this workspace, looks the same.
  const [stranger] = await r.db
    .insert(user)
    .values({ name: 'S', email: `${randomUUID()}@example.com`, emailVerified: true })
    .returning();
  await signIn(stranger!.id);
  const outside = await r.waitFor(await ask(stranger!.email), 'FAILED');
  expect(outside.run.error).toEqual(unknown.run.error);

  const [boss, admin] = [await member('OWNER'), await member('ADMIN')];
  expect(await resultOf(await ask(boss.email, admin))).toMatchObject({
    outcome: 'not_done',
    text: expect.stringContaining('Only an owner') as string,
  });
  const context = { ...admin, signal: new AbortController().signal, idempotencyKey: 'x' };
  await expect(createMemberSessions(r.db).end(boss.userId, context)).rejects.toMatchObject({
    code: 'OWNER_PROTECTED',
  });
  const [row] = await withContext(r.db, r.owner, (tx) =>
    tx.select().from(workspaceMember).where(eq(workspaceMember.userId, boss.userId)),
  );
  expect(row!.sessionsValidFrom).toBeNull();
  await worker.stop();
});
