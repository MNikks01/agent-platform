import { schema, type Database } from '@platform/database';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Config } from '../config.ts';
import type { Mailer } from '../infrastructure/mailer.ts';

const BASE_PATH = '/api/v1/auth';
const CLIENT_IP_HEADER = 'x-platform-client-ip';

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(config: Config, db: Database, mailer: Mailer, log: FastifyBaseLogger) {
  // Not awaited: waiting would let a caller time responses to learn which emails have accounts.
  // shortcut: a crash loses an unsent email and the user must ask again. Queue it in Phase 2.
  const sendLater = (to: string, subject: string, text: string) => {
    mailer.send({ to, subject, text }).catch((err: unknown) => {
      log.error({ err, subject }, 'auth email failed');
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

/** Mounts Better Auth. Its endpoints keep their own request and response shapes. */
export function registerAuthRoutes(app: FastifyInstance, auth: Auth, config: Config): void {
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
      const headers = fromNodeHeaders(request.headers);
      headers.delete('content-length');
      headers.set(CLIENT_IP_HEADER, request.ip);
      const response = await auth.handler(
        new Request(new URL(request.url, config.API_ORIGIN), {
          method: request.method,
          headers,
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, name) => void reply.header(name, value));
      // Better Auth's own response with its own content type; helmet adds nosniff and a CSP.
      // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write
      return reply.send(response.body ? await response.text() : null);
    },
  });
}
