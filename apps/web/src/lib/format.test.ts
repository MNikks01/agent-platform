import { expect, it } from 'vitest';
import { dollars, duration, safePath } from './format.ts';

it.each([
  ['/w/1/runs?x=1', '/w/1/runs?x=1'],
  [null, '/'],
  ['https://evil.test', '/'],
  ['//evil.test', '/'],
  ['/\\evil.test', '/'],
  ['javascript:alert(1)', '/'],
])('sends people only to this site: %s', (input, output) => {
  expect(safePath(input)).toBe(output);
});

it('writes durations and costs people can read', () => {
  expect([80, 4_200, 125_000, 7_260_000].map(duration)).toEqual([
    '80 ms',
    '4 s',
    '2 min 5 s',
    '2 h 1 min',
  ]);
  expect([null, 0, 0.0012, 1.5].map(dollars)).toEqual([
    'Cost unknown',
    '$0.00',
    '$0.0012',
    '$1.50',
  ]);
});
