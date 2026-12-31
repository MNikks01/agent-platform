import { metrics, type Meter } from '@opentelemetry/api';
import { expect, it } from 'vitest';

it('measures the state of Redis, how long it takes, and what failed', async () => {
  const seen: [name: string, value: number][] = [];
  const instrument = (name: string) => {
    const note = (value: number) => void seen.push([name, value]);
    return { add: note, record: note };
  };
  const meter = {
    createCounter: instrument,
    createHistogram: instrument,
    createGauge: instrument,
  } as unknown as Meter;
  metrics.setGlobalMeterProvider({ getMeter: () => meter });
  // Loaded only now, because its instruments are made when the file is read.
  const { createGuard } = await import('./guard.ts');

  const guard = createGuard(() => undefined);
  await guard(() => Promise.resolve());
  for (let i = 0; i < 3; i++) {
    await guard(() => Promise.reject(new Error('refused'))).catch(() => undefined);
  }
  await guard(() => Promise.resolve()).catch(() => undefined);
  const values = (wanted: string) =>
    seen.flatMap(([name, value]) => (name === wanted ? [value] : []));
  expect(values('redis.available')).toEqual([1, 0]);
  expect(values('redis.calls.failed')).toHaveLength(4);
  // The last call was refused without asking Redis.
  expect(values('redis.calls.duration')).toHaveLength(4);
});
