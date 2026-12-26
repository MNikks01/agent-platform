import { migrate } from '@platform/database';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer } from 'testcontainers';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    adminUrl: string;
    databaseUrl: string;
    redisUrl: string;
  }
}

/** Starts throwaway Postgres and Redis containers and applies the real migrations. */
export default async function setup(project: TestProject) {
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('pgvector/pgvector:pg18').start(),
    new GenericContainer('redis:8-alpine').withExposedPorts(6379).start(),
  ]);
  const adminUrl = postgres.getConnectionUri();
  const app = new URL(adminUrl);
  app.username = 'platform_app';
  app.password = "p'w%25";
  await migrate(adminUrl, app.href);
  await migrate(adminUrl, app.href); // Re-running must be harmless.
  project.provide('adminUrl', adminUrl);
  project.provide('databaseUrl', app.href);
  project.provide('redisUrl', `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
  return () => Promise.all([postgres.stop(), redis.stop()]);
}
