import { schema } from '@platform/database';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
