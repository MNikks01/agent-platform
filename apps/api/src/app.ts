import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { Database } from '@platform/database';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { registerAccessControl } from './common/access.ts';
import { registerErrorHandling } from './common/errors.ts';
import type { Config } from './config.ts';
import type { Mailer } from './infrastructure/mailer.ts';
import { auditRoutes } from './modules/audit.ts';
import { createAuth, registerAuthRoutes } from './modules/auth.ts';
import { registerHealthRoutes } from './modules/health.ts';
import { invitationRoutes } from './modules/invitations.ts';
import { memberRoutes } from './modules/members.ts';
import { workspaceRoutes } from './modules/workspaces.ts';

export interface Dependencies {
  config: Config;
  db: Database;
  redis: Redis;
  mailer: Mailer;
  log: FastifyBaseLogger;
}

export async function buildApp({
  config,
  db,
  redis,
  mailer,
  log,
}: Dependencies): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: log,
    genReqId: () => randomUUID(),
    trustProxy: config.TRUSTED_PROXIES.length ? config.TRUSTED_PROXIES : false,
    bodyLimit: 256 * 1024,
    requestTimeout: 30_000,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  // JSON only: a cross-site form cannot send JSON without a CORS preflight, which we refuse.
  app.removeContentTypeParser('text/plain');
  registerErrorHandling(app);
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  await app.register(helmet);
  await app.register(cors, {
    origin: config.WEB_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  });
  await app.register(rateLimit, {
    redis,
    nameSpace: 'rate-limit:',
    timeWindow: 60_000,
    max: config.RATE_LIMIT_PER_MINUTE,
    // Ordinary traffic keeps flowing while Redis is down. Auth routes override this.
    skipOnError: true,
  });

  if (config.NODE_ENV === 'development') {
    await app.register(swagger, {
      openapi: { info: { title: 'Agent Platform API', version: '1' } },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }

  const auth = createAuth(config, db, mailer, log);
  await app.register(async (routes) => {
    // Inside this scope a route that does not declare who may call it stops startup.
    registerAccessControl(routes, auth, db);
    registerHealthRoutes(routes, db, redis);
    registerAuthRoutes(routes, auth, config);
    await routes.register(
      async (v1) => {
        await v1.register(workspaceRoutes(db));
        await v1.register(memberRoutes(db));
        await v1.register(invitationRoutes(db, mailer, config));
        await v1.register(auditRoutes(db));
      },
      { prefix: '/api/v1' },
    );
  });
  return app;
}
