import { createAgents, withDefaultModel } from '@platform/agents';
import { createDatabase } from '@platform/database';
import { createLogger } from '@platform/observability';
import { stopTelemetry } from '@platform/observability/telemetry';
import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

const SHUTDOWN_TIMEOUT_MS = 20_000;

const config = loadConfig(process.env);
const log = createLogger(config.LOG_LEVEL);
const database = createDatabase({
  url: config.DATABASE_URL,
  maxConnections: config.DATABASE_POOL_SIZE,
  onIdleError: (err) => log.error({ err }, 'idle database connection failed'),
});
const redis = new Redis(config.REDIS_URL, {
  connectTimeout: 2_000,
  commandTimeout: 1_000,
  maxRetriesPerRequest: 1,
});
redis.on('error', (err: Error) => log.error({ err }, 'redis connection failed'));
const app = await buildApp({
  config,
  db: database.db,
  redis,
  log,
  agents: withDefaultModel(createAgents(), config.DEFAULT_MODEL),
});

/** Stops accepting requests, lets running ones finish, then releases connections. */
async function shutdown(reason: string, exitCode: number): Promise<void> {
  log.info({ reason }, 'shutting down');
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  await app.close();
  await Promise.allSettled([database.close(), redis.quit(), stopTelemetry()]);
  process.exit(exitCode);
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown(signal, 0));
}
process.once('uncaughtException', (err) => {
  log.fatal({ err }, 'uncaught exception');
  void shutdown('uncaughtException', 1);
});

await app.listen({ host: config.HOST, port: config.PORT });
