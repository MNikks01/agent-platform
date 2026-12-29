import { ACCOUNT_LOG, schema, withContext } from '@platform/database';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { PASSWORD, startApp, WEB_ORIGIN } from './harness.ts';
import { codeFor } from './totp.ts';

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => void (t = await startApp()));
afterAll(() => t.stop());

type Person = Awaited<ReturnType<typeof t.createUser>>;
interface Account {
  data: { twoFactorEnabled: boolean; sessions: { id: string; current: boolean }[] };
}
const auth = (path: string, cookie: string, payload: object) =>
  t.app.inject({
    method: 'POST',
    url: `/api/v1/auth${path}`,
    headers: { origin: WEB_ORIGIN, cookie },
    payload,
  });
const cookieOf = (response: Awaited<ReturnType<typeof auth>>) =>
  response.cookies
    .filter((c) => c.value)
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join('; ');
const isSignedIn = async (cookie: string) =>
  (await t.app.inject({ url: '/api/v1/account', headers: { cookie } })).statusCode === 200;

async function turnOn(person: Person) {
  const setup = await auth('/two-factor/enable', person.cookie, { password: PASSWORD });
  expect(setup.statusCode, setup.body).toBe(200);
  const { totpURI, backupCodes } = setup.json<{ totpURI: string; backupCodes: string[] }>();
  const confirmed = await auth('/two-factor/verify-totp', person.cookie, {
    code: codeFor(totpURI),
  });
  expect(confirmed.statusCode, confirmed.body).toBe(200);
  return { totpURI, backupCodes, cookie: cookieOf(confirmed) };
}

/** What the log of accounts says about a person, oldest first. */
const eventsOf = async (person: Person) =>
  (
    await withContext(t.db, { userId: person.id, workspaceId: ACCOUNT_LOG }, (tx) =>
      tx
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.actorUserId, person.id))
        .orderBy(schema.auditLog.id),
    )
  ).map(({ action, targetId, metadata, requestId }) => {
    expect(requestId).not.toBe('');
    return { action, targetId, ...metadata };
  });
const actionsOf = async (person: Person) => (await eventsOf(person)).map(({ action }) => action);

describe('the log of accounts', () => {
  it('has sign-ins, also those that failed', async () => {
    const person = await t.createUser('watched');
    expect(await eventsOf(person)).toEqual([
      { action: 'account.signed_in', targetId: person.id, ip: '127.0.0.1' },
    ]);
    await t.signIn(person.email, 'not the password');
    await vi.waitFor(async () =>
      expect(await actionsOf(person)).toEqual(['account.signed_in', 'account.sign_in_failed']),
    );
  });

  it('has every change of the second factor', async () => {
    const person = await t.createUser('watched');
    const { totpURI, cookie } = await turnOn(person);
    const first = await t.signIn(person.email);
    const second = await auth('/two-factor/verify-totp', cookieOf(first.response), {
      code: codeFor(totpURI),
    });
    expect(second.statusCode).toBe(200);
    for (const path of ['/two-factor/generate-backup-codes', '/two-factor/disable']) {
      expect((await auth(path, cookie, { password: 'wrong password' })).statusCode).toBe(400);
      expect((await auth(path, cookie, { password: PASSWORD })).statusCode).toBe(200);
    }
    expect(await actionsOf(person)).toEqual([
      'account.signed_in',
      'account.two_factor_enabled',
      'account.second_factor_asked',
      'account.signed_in',
      'account.recovery_codes_renewed',
      'account.two_factor_disabled',
    ]);
  });

  it('has new passwords', async () => {
    const person = await t.createUser('watched');
    const newPassword = 'a brand new password';
    const changed = await auth('/change-password', person.cookie, {
      currentPassword: PASSWORD,
      newPassword,
    });
    expect(changed.statusCode, changed.body).toBe(200);
    await auth('/request-password-reset', '', {
      email: person.email,
      redirectTo: `${WEB_ORIGIN}/reset`,
    });
    const redirect = await t.app.inject({ url: t.linkIn(await t.lastMail(person.email, 'Reset')) });
    const token = new URL(redirect.headers.location as string).searchParams.get('token');
    expect((await auth('/reset-password', '', { token, newPassword })).statusCode).toBe(200);
    expect((await eventsOf(person)).slice(1)).toEqual([
      { action: 'account.password_changed', targetId: person.id, ip: '127.0.0.1' },
      { action: 'account.password_reset', targetId: person.id, ip: '127.0.0.1' },
    ]);
  });

  it('keeps who deleted a workspace and an account, and nobody can open it', async () => {
    const person = await t.createUser('watched');
    const id = await t.createWorkspace(person, 'Gone');
    expect((await person.call('GET', `/workspaces/${ACCOUNT_LOG}/audit-logs`)).statusCode).toBe(
      404,
    );
    await person.call('DELETE', `/workspaces/${id}`, { name: 'Gone' });
    await person.call('DELETE', '/account', { password: PASSWORD });
    expect((await eventsOf(person)).slice(1)).toEqual([
      { action: 'workspace.deleted', targetId: id },
      { action: 'account.deleted', targetId: person.id, ip: '127.0.0.1' },
    ]);
  });
});

describe('second factor', () => {
  it('is asked for after the password, and the password alone opens nothing', async () => {
    const person = await t.createUser('careful');
    const { totpURI, cookie } = await turnOn(person);
    expect(await isSignedIn(cookie)).toBe(true);

    const first = await t.signIn(person.email);
    expect(first.response.json()).toMatchObject({ twoFactorRedirect: true });
    expect(await isSignedIn(cookieOf(first.response))).toBe(false);

    const wrong = await auth('/two-factor/verify-totp', cookieOf(first.response), {
      code: codeFor(totpURI, 0),
    });
    expect(wrong.statusCode).toBe(401);
    const right = await auth('/two-factor/verify-totp', cookieOf(first.response), {
      code: codeFor(totpURI),
    });
    expect(right.statusCode, right.body).toBe(200);
    expect(await isSignedIn(cookieOf(right))).toBe(true);
  });

  it('accepts each recovery code once', async () => {
    const person = await t.createUser('lost-phone');
    const { backupCodes } = await turnOn(person);
    const recover = async () => {
      const { response } = await t.signIn(person.email);
      return auth('/two-factor/verify-backup-code', cookieOf(response), { code: backupCodes[0] });
    };
    expect((await recover()).statusCode).toBe(200);
    expect((await recover()).statusCode).toBe(401);
  });

  it('stops guessing across new sign-ins', async () => {
    const person = await t.createUser('guessed');
    const { totpURI } = await turnOn(person);
    let last = 0;
    for (let i = 0; i < 12 && last !== 429; i++) {
      const { response } = await t.signIn(person.email);
      const guess = await auth('/two-factor/verify-totp', cookieOf(response), { code: '000000' });
      last = guess.statusCode;
    }
    expect(last).toBe(429);
    const { response } = await t.signIn(person.email);
    const right = await auth('/two-factor/verify-totp', cookieOf(response), {
      code: codeFor(totpURI),
    });
    expect(right.statusCode).toBe(429);
  });

  it('needs the password to turn on or off, and stores no readable secret', async () => {
    const person = await t.createUser('guarded');
    const on = await auth('/two-factor/enable', person.cookie, { password: 'wrong password' });
    expect(on.statusCode).toBe(400);
    const { totpURI, backupCodes, cookie } = await turnOn(person);
    const off = await auth('/two-factor/disable', cookie, { password: 'wrong password' });
    expect(off.statusCode).toBe(400);

    const [row] = await t.db
      .select()
      .from(schema.twoFactor)
      .where(eq(schema.twoFactor.userId, person.id));
    const stored = JSON.stringify(row);
    expect(stored).not.toContain(new URL(totpURI).searchParams.get('secret'));
    for (const code of backupCodes) expect(stored).not.toContain(code);
  });
});

describe('signed-in devices', () => {
  const read = async (cookie: string) =>
    (await t.app.inject({ url: '/api/v1/account', headers: { cookie } })).json<Account>().data;

  it('lists them without their tokens and signs them out', async () => {
    const person = await t.createUser('traveller');
    const phone = await t.signIn(person.email);
    const laptop = await t.signIn(person.email);
    const { sessions } = await read(person.cookie);
    expect(sessions).toHaveLength(3);
    expect(sessions.filter(({ current }) => current)).toHaveLength(1);
    const tokens = await t.db.select({ token: schema.session.token }).from(schema.session);
    const shown = JSON.stringify(sessions);
    for (const { token } of tokens) expect(shown).not.toContain(token);

    const phoneId = (await read(phone.cookie)).sessions.find(({ current }) => current)!.id;
    expect((await person.call('DELETE', `/account/sessions/${phoneId}`)).statusCode).toBe(204);
    expect(await isSignedIn(phone.cookie)).toBe(false);
    expect(await isSignedIn(laptop.cookie)).toBe(true);

    expect((await person.call('DELETE', '/account/sessions')).statusCode).toBe(204);
    expect(await isSignedIn(laptop.cookie)).toBe(false);
    expect(await isSignedIn(person.cookie)).toBe(true);
  });

  it('does not touch another person’s session', async () => {
    const [mine, theirs] = [await t.createUser('mine'), await t.createUser('theirs')];
    const { sessions } = await read(theirs.cookie);
    const attempt = await mine.call('DELETE', `/account/sessions/${sessions[0]!.id}`);
    expect(attempt.statusCode).toBe(404);
    await mine.call('DELETE', '/account/sessions');
    expect(await isSignedIn(theirs.cookie)).toBe(true);
  });

  it('keeps endpoints closed that would hand out tokens', async () => {
    const { cookie } = await t.createUser('curious');
    for (const path of ['get-session', 'list-sessions']) {
      const response = await t.app.inject({ url: `/api/v1/auth/${path}`, headers: { cookie } });
      expect(response.statusCode, path).toBe(404);
    }
  });
});

describe('deleting an account', () => {
  it('needs the password, and removes the person but not what they did', async () => {
    const owner = await t.createUser('owner');
    const id = await t.createWorkspace(owner);
    const leaver = await t.addMember(owner, id, 'ENGINEER');
    const wrong = await leaver.call('DELETE', '/account', { password: 'wrong password' });
    expect(wrong.statusCode).toBe(403);
    expect((await leaver.call('DELETE', '/account', { password: PASSWORD })).statusCode).toBe(204);

    expect(await isSignedIn(leaver.cookie)).toBe(false);
    expect((await t.signIn(leaver.email)).response.statusCode).toBe(401);
    const [row] = await t.db.select().from(schema.user).where(eq(schema.user.id, leaver.id));
    expect(JSON.stringify(row)).not.toContain(leaver.email);
    const audit = await owner.call('GET', `/workspaces/${id}/audit-logs`);
    const entries = audit.json<{ data: { action: string; actorName: string }[] }>().data;
    expect(entries[0]).toMatchObject({ action: 'member.removed', actorName: 'Deleted person' });
    const members = await owner.call('GET', `/workspaces/${id}/members`);
    expect(members.json<{ data: unknown[] }>().data).toHaveLength(1);
  });

  it('is refused while the person owns a workspace', async () => {
    const owner = await t.createUser('sole-owner');
    await t.createWorkspace(owner);
    expect((await owner.call('DELETE', '/account', { password: PASSWORD })).statusCode).toBe(409);
    expect(await isSignedIn(owner.cookie)).toBe(true);
  });
});

describe('deleting a workspace', () => {
  const rowsOf = async (workspaceId: string) => {
    const admin = new pg.Client(inject('adminUrl'));
    await admin.connect();
    const { rows: tables } = await admin.query<{ name: string }>(
      `select table_name as name from information_schema.columns
       where column_name = 'workspace_id' and table_schema = 'public'`,
    );
    const counts: Record<string, number> = {};
    for (const { name } of tables) {
      const { rows } = await admin.query<{ n: number }>(
        `select count(*)::int as n from "${name}" where workspace_id = $1`,
        [workspaceId],
      );
      if (rows[0]!.n) counts[name] = rows[0]!.n;
    }
    await admin.end();
    return counts;
  };

  it('is for owners who type its name, and leaves nothing behind', async () => {
    const owner = await t.createUser('owner');
    const id = await t.createWorkspace(owner, 'Old project');
    const neighbour = await t.createWorkspace(owner, 'Neighbour');
    const admin = await t.addMember(owner, id, 'ADMIN');
    const remove = (person: Person, name: string) =>
      person.call('DELETE', `/workspaces/${id}`, { name });
    expect((await remove(admin, 'Old project')).statusCode).toBe(403);
    expect((await remove(owner, 'old project')).statusCode).toBe(400);

    const started = await owner.call('POST', `/workspaces/${id}/executions`, {
      agentId: 'diagnostic',
      input: { scenario: 'ok' },
    });
    expect(started.statusCode, started.body).toBe(201);
    expect((await remove(owner, 'Old project')).statusCode).toBe(409);
    const run = started.json<{ data: { id: string } }>().data.id;
    await owner.call('POST', `/workspaces/${id}/executions/${run}/cancel`);
    const set = await owner.call('PUT', `/workspaces/${id}/agent-settings/devops`, {
      version: 0,
      enabled: false,
      mode: 'ADVISORY',
      model: null,
      maxTokens: null,
      maxMinutes: null,
      maxCostUsd: null,
    });
    expect(set.statusCode, set.body).toBe(200);

    const before = await rowsOf(neighbour);
    expect(Object.keys(await rowsOf(id))).toContain('audit_log');
    const gone = await remove(owner, 'Old project');
    expect(gone.statusCode, gone.body).toBe(204);
    expect(await rowsOf(id)).toEqual({});
    expect(await rowsOf(neighbour)).toEqual(before);
    expect((await owner.call('GET', `/workspaces/${id}`)).statusCode).toBe(404);
  });

  it('is refused by the database itself to anyone but an owner', async () => {
    const owner = await t.createUser('owner');
    const stranger = await t.createUser('stranger');
    const id = await t.createWorkspace(owner);
    const outcome = await withContext(t.db, { userId: stranger.id, workspaceId: id }, (tx) =>
      tx.execute<{ outcome: string }>(sql`select delete_workspace(${id}) as outcome`),
    );
    expect(outcome.rows[0]!.outcome).toBe('not_owner');
    expect((await owner.call('GET', `/workspaces/${id}`)).statusCode).toBe(200);
  });
});

it('lets only a person with a second factor change whether approvals need one', async () => {
  const person = await t.createUser('strict');
  const id = await t.createWorkspace(person);
  const save = (cookie: string, payload: object) =>
    t.app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${id}`,
      headers: { origin: WEB_ORIGIN, cookie },
      payload,
    });
  const refused = await save(person.cookie, { approvalNeedsSecondFactor: true });
  expect(refused.statusCode).toBe(403);
  expect(refused.body).toContain('turn on your own');
  // The form sends every setting, so an unchanged one must not stop the others.
  const named = { name: 'Strict', approvalNeedsSecondFactor: false };
  expect((await save(person.cookie, named)).statusCode).toBe(200);

  const { cookie } = await turnOn(person);
  const saved = await save(cookie, { name: 'Strict', approvalNeedsSecondFactor: true });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(saved.json()).toMatchObject({ data: { approvalNeedsSecondFactor: true } });
  const logged = await withContext(t.db, { userId: person.id, workspaceId: id }, (tx) =>
    tx
      .select({ metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'workspace.updated'))
      .orderBy(schema.auditLog.id),
  );
  expect(logged.map(({ metadata }) => metadata)).toEqual([
    { name: 'Strict' },
    { approvalNeedsSecondFactor: true },
  ]);

  expect((await auth('/two-factor/disable', cookie, { password: PASSWORD })).statusCode).toBe(200);
  const { cookie: weaker } = await t.signIn(person.email);
  expect((await save(weaker, { approvalNeedsSecondFactor: false })).statusCode).toBe(403);
});
