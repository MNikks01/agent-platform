import { AppError } from '@platform/contracts';
import { queueEmail, schema, type Database } from '@platform/database';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders } from 'better-auth/node';
import { twoFactor } from 'better-auth/plugins/two-factor';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import type { Counter } from '../common/limits.ts';
import type { Config } from '../config.ts';
import { needsSession, type AccountLog } from './account-log.ts';

const BASE_PATH = '/api/v1/auth';
const CLIENT_IP_HEADER = 'x-platform-client-ip';
const REQUEST_ID_HEADER = 'x-platform-request-id';

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(
  config: Config,
  db: Database,
  log: FastifyBaseLogger,
  accounts: AccountLog,
) {
  // Not awaited: waiting would let a caller time responses to learn which emails have accounts.
  const sendLater = (to: string, subject: string, text: string) => {
    queueEmail(db, { to, subject, text }).catch((err: unknown) => {
      log.error({ err, subject }, 'auth email could not be queued');
    });
    return Promise.resolve();
  };

  return betterAuth({
    appName: 'Agent Platform',
    baseURL: config.API_ORIGIN,
    basePath: BASE_PATH,
    secret: config.AUTH_SECRET,
    trustedOrigins: [config.WEB_ORIGIN],
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }, request) => {
        await accounts.write('account.password_reset', user.id, {
          ip: request?.headers.get(CLIENT_IP_HEADER) ?? '',
          requestId: request?.headers.get(REQUEST_ID_HEADER) ?? '',
        });
      },
      sendResetPassword: ({ user, url }) =>
        sendLater(user.email, 'Reset your password', `Reset your password: ${url}`),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ user, url }) =>
        sendLater(user.email, 'Verify your email', `Verify your email address: ${url}`),
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    // The Fastify limiter covers these routes with one shared Redis-backed policy.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    // Locks for 15 minutes after ten wrong codes, by itself.
    plugins: [twoFactor()],
    // They hand session tokens or the shared secret to the browser. `/account` replaces them.
    disabledPaths: [
      '/get-session',
      '/list-sessions',
      '/revoke-session',
      '/revoke-sessions',
      '/revoke-other-sessions',
      '/two-factor/get-totp-uri',
    ],
    advanced: {
      // Explicit, because Better Auth turns both checks off by itself when NODE_ENV is "test".
      disableOriginCheck: false,
      disableCSRFCheck: false,
      useSecureCookies: config.API_ORIGIN.startsWith('https://'),
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      database: { generateId: false },
    },
  });
}

const MAX_WRONG_PASSWORDS = 10;
const WRONG_PASSWORD_MS = 15 * 60_000;

interface Attempts {
  count: Counter;
  redis: Redis;
}

/**
 * Counts attempts for one account, from wherever they come. Counted before the password is checked, so
 * that many at once do not slip through. Anyone can use up the attempts of an address they know: its
 * owner stays signed in elsewhere and waits at most 15 minutes.
 */
function createAttempts({ count, redis }: Attempts) {
  const keyOf = (email: string) =>
    `sign-in:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex')}`;
  return {
    async isAllowed(email: string): Promise<boolean> {
      const { current } = await count(keyOf(email), WRONG_PASSWORD_MS).catch((cause: unknown) => {
        throw new AppError(
          'UNAVAILABLE',
          'Sign-in is not possible right now. Try again in a moment',
          {
            cause,
          },
        );
      });
      return current <= MAX_WRONG_PASSWORDS;
    },
    forget: (email: string) => redis.del(keyOf(email)),
  };
}

/** Mounts Better Auth. Its endpoints keep their own request and response shapes. */
export function registerAuthRoutes(
  app: FastifyInstance,
  auth: Auth,
  config: Config,
  counting: Attempts,
  accounts: AccountLog,
): void {
  const attempts = createAttempts(counting);
  app.route({
    method: ['GET', 'POST'],
    url: `${BASE_PATH}/*`,
    schema: { hide: true },
    config: {
      access: 'public',
      rateLimit: {
        max: (request) =>
          request.method === 'POST'
            ? config.AUTH_RATE_LIMIT_PER_MINUTE
            : config.RATE_LIMIT_PER_MINUTE,
        keyGenerator: (request) => `auth:${request.method}:${request.ip}`,
        // Password guessing must stay limited, so sign-in stops while Redis is down.
        skipOnError: false,
      },
    },
    async handler(request, reply) {
      const { email } = (request.body ?? {}) as { email?: unknown };
      const path = request.url.split('?')[0]!.slice(BASE_PATH.length);
      const isSignIn = path === '/sign-in/email';
      const account = isSignIn && typeof email === 'string' ? email : undefined;
      if (account !== undefined && !(await attempts.isAllowed(account))) {
        return reply.status(429).send({
          code: 'TOO_MANY_ATTEMPTS',
          message: 'Too many attempts for this account. Try again in 15 minutes.',
        });
      }
      const headers = fromNodeHeaders(request.headers);
      headers.delete('content-length');
      headers.set(CLIENT_IP_HEADER, request.ip);
      headers.set(REQUEST_ID_HEADER, request.id);
      const session = needsSession(path) ? await auth.api.getSession({ headers }) : null;
      const response = await auth.handler(
        new Request(new URL(request.url, config.API_ORIGIN), {
          method: request.method,
          headers,
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        }),
      );
      if (account !== undefined && response.ok) {
        // The person is signed in. At worst their earlier mistakes still count for a while.
        await attempts.forget(account).catch((err: unknown) => {
          request.log.warn({ err }, 'could not forget the attempts');
        });
      }
      const text = response.body ? await response.text() : null;
      if (request.method === 'POST') {
        await accounts.record({
          path,
          email: account,
          before: session?.user,
          ok: response.ok,
          answer: jsonOf(text),
          ip: request.ip,
          requestId: request.id,
        });
      }
      reply.status(response.status);
      response.headers.forEach((value, name) => void reply.header(name, value));
      // Better Auth's own response with its own content type; helmet adds nosniff and a CSP.
      // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
      return reply.send(text);
    },
  });
}

function jsonOf(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    // Not every answer is JSON, and only JSON ones say who signed in.
    return null;
  }
}
