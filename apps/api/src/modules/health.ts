import { AppError } from '@platform/contracts';
import type { Database } from '@platform/database';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { setTimeout as delay } from 'node:timers/promises';

const PROBE_TIMEOUT_MS = 2_000;

export function registerHealthRoutes(app: FastifyInstance, db: Database, redis: Redis): void {
  const config = { access: 'public', rateLimit: false } as const;

  /** The process runs. Restarting it would not fix a broken dependency, so none is checked. */
  app.get('/health/live', { config, schema: { hide: true } }, async () => ({ status: 'ok' }));

  /**
   * Whether this instance may receive traffic. Without Redis it still can: the answer then says
   * `degraded`, which a deployment does not accept (deploy/platform.sh).
   */
  app.get('/health/ready', { config, schema: { hide: true } }, async (request) => {
    const timeout = async () => {
      await delay(PROBE_TIMEOUT_MS, undefined, { ref: false });
      throw new Error('Probe timed out');
    };
    const probe = (check: PromiseLike<unknown>) => Promise.race([check, timeout()]);
    const [postgres, cache] = await Promise.allSettled([
      probe(db.execute(sql`select 1`)),
      probe(redis.ping()),
    ]);
    if (postgres.status === 'rejected') {
      request.log.error({ err: postgres.reason as unknown }, 'not ready');
      throw new AppError('UNAVAILABLE', 'The database is unavailable');
    }
    if (cache.status === 'rejected') {
      request.log.error({ err: cache.reason as unknown }, 'redis does not answer');
      return { status: 'degraded' };
    }
    return { status: 'ok' };
  });
}
