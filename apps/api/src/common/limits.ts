import { metrics } from '@opentelemetry/api';
import { AppError } from '@platform/contracts';
import type { Guard } from '@platform/messaging';
import type { FastifyRateLimitStore, FastifyRateLimitStoreCtor } from '@fastify/rate-limit';
import type { Redis } from 'ioredis';
import { z } from 'zod';

export interface Counted {
  current: number;
  /** Milliseconds until counting starts again. */
  ttl: number;
}
export type Counter = (key: string, windowMs: number) => Promise<Counted>;

/** Requests that Redis could not count: `local` ones were counted here, `refused` ones were turned away. */
const uncounted = metrics.getMeter('api').createCounter('limits.degraded');

/** Enough for many clients, and a bound on memory when someone uses many addresses. */
const MAX_KEYS = 10_000;

/** Counts in Redis, for all processes together. */
export const createCounter =
  (redis: Redis, guard: Guard): Counter =>
  (key, windowMs) =>
    guard(async () => {
      const results = await redis
        .multi()
        .set(key, 0, 'PX', windowMs, 'NX')
        .incr(key)
        .pttl(key)
        .exec();
      const numbers = results?.slice(1).map(([error, value]) => {
        if (error) throw error;
        return Number(value);
      });
      if (numbers?.length !== 2) throw new Error('Redis did not count');
      return { current: numbers[0]!, ttl: numbers[1]! };
    });

/** Counts in this process only. With one process it is as strict as Redis. */
export function createLocalCounter(maxKeys = MAX_KEYS) {
  const counts = new Map<string, { current: number; endsAt: number }>();
  return (key: string, windowMs: number): Counted => {
    const now = Date.now();
    let entry = counts.get(key);
    if (!entry || entry.endsAt <= now) {
      counts.delete(key);
      if (counts.size >= maxKeys) counts.delete(counts.keys().next().value!);
      entry = { current: 0, endsAt: now + windowMs };
      counts.set(key, entry);
    }
    entry.current++;
    return { current: entry.current, ttl: entry.endsAt - now };
  };
}

/** What the limiter really passes for a route. Its types say something else. */
const childOptions = z.object({
  skipOnError: z.boolean(),
  routeInfo: z.object({ method: z.union([z.string(), z.array(z.string())]), url: z.string() }),
});

/**
 * Where the rate limiter counts. While Redis does not answer, this process counts for itself. A route
 * with `skipOnError: false` checks a password, and refuses instead: several processes together would
 * allow more guesses than one.
 */
export function createLimitStore(count: Counter): FastifyRateLimitStoreCtor {
  const countHere = createLocalCounter();
  return class LimitStore implements FastifyRateLimitStore {
    private readonly prefix: string;
    private readonly isStrict: boolean;

    constructor(_options: object, prefix = 'rate-limit:', isStrict = false) {
      this.prefix = prefix;
      this.isStrict = isStrict;
    }

    incr: FastifyRateLimitStore['incr'] = (key, callback, windowMs) => {
      const name = `${this.prefix}${key}`;
      count(name, windowMs)
        .catch(() => {
          uncounted.add(1, { outcome: this.isStrict ? 'refused' : 'local' });
          if (!this.isStrict) return countHere(name, windowMs);
          throw new AppError(
            'UNAVAILABLE',
            'This is not possible right now. Try again in a moment',
          );
        })
        .then(
          (counted) => callback(null, counted),
          (error: unknown) => callback(error as Error),
        );
    };

    child: FastifyRateLimitStore['child'] = (options) => {
      const { routeInfo, skipOnError } = childOptions.parse(options);
      const prefix = `${this.prefix}${String(routeInfo.method)}${routeInfo.url}-`;
      return new LimitStore(options, prefix, !skipOnError);
    };
  };
}
