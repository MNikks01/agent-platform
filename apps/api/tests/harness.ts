import type { Role } from '@platform/contracts';
import { createAgents } from '@platform/agents';
import { createDatabase, schema } from '@platform/database';
import { createLogger } from '@platform/observability';
import { and, desc, eq, like } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, inject, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

export const WEB_ORIGIN = 'http://web.test';
export const PASSWORD = 'correct horse battery';

// One per test file, so sessions survive an API restart within it.
const AUTH_SECRET = randomBytes(32).toString('hex');

export async function startApp(env: Record<string, string> = {}) {
  const config = loadConfig({
    NODE_ENV: 'development',
    LOG_LEVEL: 'silent',
    API_ORIGIN: 'http://api.test',
    WEB_ORIGIN,
    DATABASE_URL: inject('databaseUrl'),
    REDIS_URL: inject('redisUrl'),
    AUTH_SECRET,
    ENCRYPTION_KEYS: randomBytes(32).toString('base64'),
    RATE_LIMIT_PER_MINUTE: '100000',
    AUTH_RATE_LIMIT_PER_MINUTE: '100000',
    ...env,
  });
  const database = createDatabase({
    url: config.DATABASE_URL,
    maxConnections: 5,
    onIdleError: () => {},
  });
  const redis = new Redis(config.REDIS_URL, { commandTimeout: 1_000, maxRetriesPerRequest: 1 });
  redis.on('error', () => {});
  const app = await buildApp({
    config,
    db: database.db,
    redis,
    agents: createAgents(),
    log: createLogger(config.LOG_LEVEL),
  });

  /** Mail is queued, not sent: the worker's tests cover sending. */
  const lastMail = (to: string, subject = '') =>
    vi.waitFor(async () => {
      const { emailOutbox } = schema;
      const [mail] = await database.db
        .select()
        .from(emailOutbox)
        .where(and(eq(emailOutbox.recipient, to), like(emailOutbox.subject, `${subject}%`)))
        .orderBy(desc(emailOutbox.id))
        .limit(1);
      if (!mail) throw new Error(`No mail for ${to}`);
      return mail.body;
    }, 15_000);
  const linkIn = (text: string) => /https?:\/\/\S+/.exec(text)![0];

  async function signIn(email: string, password = PASSWORD) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in/email',
      headers: { origin: WEB_ORIGIN },
      payload: { email, password },
    });
    const cookie = response.cookies
      .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
      .join('; ');
    return { response, cookie };
  }

  /** Registers, verifies by following the emailed link, and signs in: the real flow. */
  async function createUser(name = 'user') {
    const email = `${name}-${randomUUID()}@example.com`;
    const signUp = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-up/email',
      headers: { origin: WEB_ORIGIN },
      payload: { email, password: PASSWORD, name },
    });
    expect(signUp.statusCode, signUp.body).toBe(200);
    await app.inject({ method: 'GET', url: linkIn(await lastMail(email)) });
    const { response, cookie } = await signIn(email);
    expect(response.statusCode, response.body).toBe(200);
    const id = response.json<{ user: { id: string } }>().user.id;
    const call = (method: NonNullable<InjectOptions['method']>, path: string, payload?: object) =>
      app.inject({
        method,
        url: `/api/v1${path}`,
        headers: { cookie },
        ...(payload && { payload }),
      });
    return { id, email, cookie, call };
  }
  type User = Awaited<ReturnType<typeof createUser>>;

  async function createWorkspace(owner: User, name = 'Acme') {
    const response = await owner.call('POST', '/workspaces', { name });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ data: { id: string } }>().data.id;
  }

  const invitationToken = async (email: string) =>
    /token=([\w-]+)/.exec(await lastMail(email))![1]!;

  async function addMember(owner: User, workspaceId: string, role: Role) {
    const user = await createUser(role.toLowerCase());
    const invited = await owner.call('POST', `/workspaces/${workspaceId}/invitations`, {
      email: user.email,
      role,
    });
    expect(invited.statusCode, invited.body).toBe(201);
    const accepted = await user.call('POST', `/workspaces/${workspaceId}/invitations/accept`, {
      token: await invitationToken(user.email),
    });
    expect(accepted.statusCode, accepted.body).toBe(204);
    return user;
  }

  return {
    app,
    db: database.db,
    lastMail,
    linkIn,
    signIn,
    createUser,
    createWorkspace,
    addMember,
    invitationToken,
    async stop() {
      await app.close();
      redis.disconnect();
      await database.close();
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;
export type TestUser = Awaited<ReturnType<TestApp['createUser']>>;
