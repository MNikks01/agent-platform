import { expect, it } from 'vitest';
import { safeError } from './safe-error.ts';

it('keeps what helps and drops the data an error carries', () => {
  const postgres = Object.assign(new Error('duplicate key'), { code: '23505', detail: 'SECRET' });
  const query = Object.assign(
    new Error('Failed query: insert\nparams: SECRET', { cause: postgres }),
    {
      params: ['SECRET'],
    },
  );
  const logged = JSON.stringify(
    safeError(new AggregateError([new Error('outer', { cause: query })], 'several')),
  );
  expect(logged).not.toContain('SECRET');
  expect(logged).toContain('Database query failed');
  expect(logged).toContain('23505');
});
