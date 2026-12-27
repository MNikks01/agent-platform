import { expect, it } from 'vitest';
import { deviceName, dollars, duration, safePath } from './format.ts';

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

it('names a browser and its system, and admits what it does not know', () => {
  const chrome =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/141.0 Safari/537.36';
  expect(deviceName(chrome)).toBe('Chrome on macOS');
  expect(deviceName(`${chrome} Edg/141.0`)).toBe('Edge on macOS');
  expect(
    deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Safari/604.1'),
  ).toBe('Safari on iOS');
  expect(deviceName('curl/8.0')).toBeNull();
  expect(deviceName(null)).toBeNull();
});
