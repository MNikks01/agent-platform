import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { AgentRegistry } from '@platform/agent-runtime';
import type { Database } from '@platform/database';
import { createGuard, createNotifier, createQueues, createRoster } from '@platform/messaging';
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
import { createCounter, createLimitStore } from './common/limits.ts';
import type { Config } from './config.ts';
import { accountRoutes } from './modules/account.ts';
import { alertRoutes } from './modules/alerts.ts';
import { approvalRoutes } from './modules/approvals.ts';
import { auditRoutes } from './modules/audit.ts';
import { createAccountLog } from './modules/account-log.ts';
import { createAuth, registerAuthRoutes } from './modules/auth.ts';
import { exportRoutes } from './modules/export.ts';
import { performanceRoutes } from './modules/performance.ts';
import { evaluationRoutes } from './modules/evaluations.ts';
import { agentSettingsRoutes } from './modules/agent-settings.ts';
import { executionRoutes } from './modules/executions.ts';
import { registerHealthRoutes } from './modules/health.ts';
import { feedbackRoutes } from './modules/feedback.ts';
import { integrationRoutes } from './modules/integrations.ts';
import { invitationRoutes } from './modules/invitations.ts';
import { memberRoutes } from './modules/members.ts';
import { streamRoutes } from './modules/stream.ts';
import { workspaceRoutes } from './modules/workspaces.ts';

export interface Dependencies {
  config: Config;
  db: Database;
  redis: Redis;
  agents: AgentRegistry;
  log: FastifyBaseLogger;
}

export async function buildApp({
  config,
  db,
  redis,
  agents,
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
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  const guard = createGuard((isAway, err) => {
    if (isAway)
      app.log.error({ err }, 'redis does not answer, so this process counts requests itself');
    else app.log.info('redis answers again');
  });
  const count = createCounter(redis, guard);
  await app.register(rateLimit, {
    store: createLimitStore(count),
    timeWindow: 60_000,
    max: config.RATE_LIMIT_PER_MINUTE,
    // Ordinary traffic keeps flowing while Redis is down. Routes that check a password override this.
    skipOnError: true,
  });

  if (config.NODE_ENV === 'development') {
    await app.register(swagger, {
      openapi: { info: { title: 'Agent Platform API', version: '1' } },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }

  const queues = createQueues(redis);
  app.addHook('onClose', () => queues.close());
  const runtime = { config, db, agents, notifier: createNotifier(queues, redis, guard), log };
  const accounts = createAccountLog(db, log);
  const auth = createAuth(config, db, log, accounts);
  await app.register(async (routes) => {
    // Inside this scope a route that does not declare who may call it stops startup.
    registerAccessControl(routes, auth, db);
    registerHealthRoutes(routes, db, redis);
    registerAuthRoutes(routes, auth, config, { count, redis }, accounts);
    await routes.register(
      async (v1) => {
        await v1.register(accountRoutes(db, auth, config));
        await v1.register(workspaceRoutes(db));
        await v1.register(memberRoutes(db));
        await v1.register(invitationRoutes(db, config));
        await v1.register(auditRoutes(db, config));
        await v1.register(integrationRoutes(db, config));
        await v1.register(alertRoutes(runtime));
        await v1.register(evaluationRoutes(agents));
        await v1.register(agentSettingsRoutes(db, agents));
        await v1.register(executionRoutes(runtime));
        await v1.register(approvalRoutes(runtime));
        await v1.register(performanceRoutes(db, agents, createRoster(redis, guard)));
        await v1.register(feedbackRoutes(db, agents));
        await v1.register(exportRoutes(db, config));
        await v1.register(streamRoutes(db, redis, agents));
      },
      { prefix: '/api/v1' },
    );
  });
  return app;
}
