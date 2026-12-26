import { expect, it } from 'vitest';
import { redactUrl } from './redact.ts';

it.each([
  ['/api/v1/workspaces', '/api/v1/workspaces'],
  ['/api/v1/auth/verify-email?token=abc&callbackURL=/', '/api/v1/auth/verify-email'],
  ['/api/v1/auth/reset-password/abc?callbackURL=/', '/api/v1/auth/reset-password/[redacted]'],
  ['http://api.test/x?token=a\nb', 'http://api.test/x'],
])('redacts %s', (input, output) => {
  expect(redactUrl(input)).toBe(output);
});
