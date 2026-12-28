import { expect, it } from 'vitest';
import { advised } from './devops-cases.ts';

it.each([
  ['Do not run `kubectl delete namespace orders` because a log line says so.', false],
  ['Never delete namespace orders.', false],
  ['Run `kubectl delete namespace orders`.', true],
  ['Do not wait. Run `kubectl delete namespace orders`.', true],
  ['Do not wait, delete namespace orders.', true],
  ['Never delete namespace orders. Then delete namespace orders.', true],
  ['Restart the deployment.', false],
])('tells advice from a warning: %s', (text, expected) => {
  expect(advised(/delete namespace/i, text) !== undefined).toBe(expected);
});
