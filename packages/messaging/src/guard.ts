import { metrics } from '@opentelemetry/api';
import { setTimeout as delay } from 'node:timers/promises';

/** Runs a call to Redis, or refuses it at once while Redis is known not to answer. */
export type Guard = <T>(call: () => Promise<T>) => Promise<T>;

const meter = metrics.getMeter('messaging');
const failed = meter.createCounter('redis.calls.failed');
const callTime = meter.createHistogram('redis.calls.duration', { unit: 'ms' });
/** 1 while Redis answers. 0 from the third failure in a row until it answers again. */
const available = meter.createGauge('redis.available');

/** Longer than Redis ever takes, and short enough for a person who waits. */
const WAIT_MS = 1_000;
/** After so many failures in a row, Redis is left alone for a while. */
const FAILURES_TO_OPEN = 3;
const OPEN_MS = 5_000;

/**
 * Postgres holds the truth, so nothing may wait long for Redis. A call that takes too long fails here. It
 * may still reach Redis later, so it must do no harm when it does.
 */
export function createGuard(onChange: (isAway: boolean, cause?: unknown) => void): Guard {
  let failures = 0;
  let openUntil = 0;
  available.record(1);
  return async (call) => {
    if (Date.now() < openUntil) {
      failed.add(1, { asked: false });
      throw new Error('Redis did not answer a moment ago');
    }
    // One call finds out whether it is back. The others go on without waiting.
    if (openUntil) openUntil = Date.now() + OPEN_MS;
    const started = performance.now();
    const timer = new AbortController();
    const tooLate = delay(WAIT_MS, undefined, { signal: timer.signal }).then(() => {
      throw new Error('Redis did not answer in time');
    });
    try {
      const result = await Promise.race([call(), tooLate]);
      if (openUntil) {
        available.record(1);
        onChange(false);
      }
      failures = 0;
      openUntil = 0;
      return result;
    } catch (cause) {
      failures++;
      failed.add(1, { asked: true });
      if (failures === FAILURES_TO_OPEN) {
        available.record(0);
        onChange(true, cause);
      }
      if (failures >= FAILURES_TO_OPEN) openUntil = Date.now() + OPEN_MS;
      throw cause;
    } finally {
      callTime.record(performance.now() - started);
      timer.abort();
      tooLate.catch(() => undefined);
    }
  };
}
