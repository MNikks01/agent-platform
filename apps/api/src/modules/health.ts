import type { Database } from '@platform/database';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { setTimeout as delay } from 'node:timers/promises';
import { AppError } from '../common/errors.ts';

const PROBE_TIMEOUT_MS = 2_000;

export function registerHealthRoutes(app: FastifyInstance, db: Database, redis: Redis): void {
  const config = { access: 'public', rateLimit: false } as const;

  /** The process runs. Restarting it would not fix a broken dependency, so none is checked. */
  app.get('/health/live', { config, schema: { hide: true } }, async () => ({ status: 'ok' }));

  /** Every dependency answers, so this instance may receive traffic. */
  app.get('/health/ready', { config, schema: { hide: true } }, async (request) => {
    const timeout = async () => {
      await delay(PROBE_TIMEOUT_MS, undefined, { ref: false });
      throw new Error('Probe timed out');
    };
    const probe = (check: PromiseLike<unknown>) => Promise.race([check, timeout()]);
    const results = await Promise.allSettled([
      probe(db.execute(sql`select 1`)),
      probe(redis.ping()),
    ]);
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    if (failed.length) {
      request.log.error({ err: new AggregateError(failed) }, 'not ready');
      throw new AppError('UNAVAILABLE', 'A dependency is unavailable');
    }
    return { status: 'ok' };
  });
}
