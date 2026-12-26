import { expect, it } from 'vitest';
import { operationHash, storable } from './json.ts';

const tool = { name: 'restart', version: '1' };

it('ignores key order and nothing else', () => {
  const base = operationHash(tool, {
    service: 'api',
    options: { force: false, hosts: ['a', 'b'] },
  });
  expect(
    operationHash(tool, { options: { hosts: ['a', 'b'], force: false }, service: 'api' }),
  ).toBe(base);
  const others = [
    operationHash(tool, { service: 'api', options: { force: true, hosts: ['a', 'b'] } }),
    operationHash(tool, { service: 'api', options: { force: false, hosts: ['b', 'a'] } }),
    operationHash(tool, { service: 'api', options: { force: 'false', hosts: ['a', 'b'] } }),
    operationHash(
      { ...tool, version: '2' },
      { service: 'api', options: { force: false, hosts: ['a', 'b'] } },
    ),
    operationHash(
      { ...tool, name: 'stop' },
      { service: 'api', options: { force: false, hosts: ['a', 'b'] } },
    ),
  ];
  expect(new Set([base, ...others]).size).toBe(6);
});

it('removes what Postgres cannot store', () => {
  expect(storable({ a: ['x\0y', '\ud800'], b: undefined })).toEqual({ a: ['xy', '\ufffd'] });
  expect(storable<unknown>(undefined)).toBeNull();
});
