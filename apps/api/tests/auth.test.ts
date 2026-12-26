import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, startApp, WEB_ORIGIN, type TestApp } from './harness.ts';

let t: TestApp;
beforeAll(async () => void (t = await startApp()));
afterAll(() => t.stop());

const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
  t.app.inject({
    method: 'POST',
    url: `/api/v1/auth${url}`,
    headers: { origin: WEB_ORIGIN, ...headers },
    payload,
  });
const signUp = (email: string, password = PASSWORD) =>
  post('/sign-up/email', { email, password, name: 'U' });

describe('authentication', () => {
  it('refuses sign-in until the email is verified', async () => {
    await signUp('unverified@example.com');
    expect((await t.signIn('unverified@example.com')).response.statusCode).toBe(403);
  });

  it('answers a duplicate sign-up like a new one', async () => {
    const user = await t.createUser();
    const again = await signUp(user.email);
    expect(again.statusCode).toBe(200);
    expect(again.json<{ token: unknown }>().token).toBeNull();
  });

  it('rejects short passwords and wrong passwords', async () => {
    expect((await signUp('s@example.com', 'short')).statusCode).toBe(400);
    const user = await t.createUser();
    expect((await t.signIn(user.email, 'not the password')).response.statusCode).toBe(401);
  });

  it('sets an HttpOnly, SameSite session cookie', async () => {
    const user = await t.createUser();
    const { response } = await t.signIn(user.email);
    const cookie = response.cookies.find((c) => c.name.includes('session_token'));
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
  });

  it('ends the session on sign-out', async () => {
    const user = await t.createUser();
    expect((await user.call('GET', '/workspaces')).statusCode).toBe(200);
    expect((await post('/sign-out', {}, { cookie: user.cookie })).statusCode).toBe(200);
    expect((await user.call('GET', '/workspaces')).statusCode).toBe(401);
  });

  it('recovers an account and revokes every older session', async () => {
    const user = await t.createUser();
    await post('/request-password-reset', {
      email: user.email,
      redirectTo: `${WEB_ORIGIN}/reset`,
    });
    const redirect = await t.app.inject({ url: t.linkIn(await t.lastMail(user.email, 'Reset')) });
    const token = new URL(redirect.headers.location as string).searchParams.get('token');
    const reset = await post('/reset-password', { token, newPassword: 'a brand new password' });
    expect(reset.statusCode, reset.body).toBe(200);

    expect((await user.call('GET', '/workspaces')).statusCode).toBe(401);
    expect((await t.signIn(user.email)).response.statusCode).toBe(401);
    expect((await t.signIn(user.email, 'a brand new password')).response.statusCode).toBe(200);
  });

  it('refuses cross-origin auth calls and foreign redirect targets', async () => {
    const user = await t.createUser();
    const evil = { origin: 'https://evil.test', cookie: user.cookie };
    expect((await post('/sign-out', {}, evil)).statusCode).toBe(403);
    const redirect = await post('/request-password-reset', {
      email: user.email,
      redirectTo: 'https://evil.test/steal',
    });
    expect(redirect.statusCode).toBe(403);
  });

  it('rejects a forged session cookie', async () => {
    const response = await t.app.inject({
      url: '/api/v1/workspaces',
      headers: { cookie: 'better-auth.session_token=forged.signature' },
    });
    expect(response.statusCode).toBe(401);
  });
});
