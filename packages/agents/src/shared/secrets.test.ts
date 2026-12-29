import { describe, expect, it } from 'vitest';
import { HIDDEN, hideSecrets } from './secrets.ts';

// Put together here, so that no scanner takes this file for a leak.
const made = (...parts: string[]) => parts.join('');
const LONG = 'a1B2c3D4e5F6g7H8i9J0';

describe('secrets in source code', () => {
  it.each([
    ['a token', `const t = "${made('gh', 'p_', LONG)}";`, made('gh', 'p_', LONG)],
    ['an AWS key', `id: ${made('AK', 'IA', 'ABCDEFGH12345678')}`, made('AK', 'IA')],
    ['a password in an address', 'postgres://app:hunter2x@db/app', 'hunter2x'],
    ['a named value', `const dbPassword: string = 'hunter2-prod';`, 'hunter2-prod'],
    ['a named value in JSON', `{ "api_key": "${LONG}" }`, LONG],
    ['a line of an .env file', `API_SECRET_KEY=${LONG}`, LONG],
    ['a search result', `src/a.js:3:  token: '${LONG}',`, LONG],
    ['a value cut off by the search', `src/a.js:3:  token: '${LONG}`, LONG],
    ['a key', made('-----BEGIN ', 'PRIVATE KEY-----\n', LONG, '\n'), LONG],
    ['a line from the middle of a key', `k.pem:7:${'Ab1/'.repeat(16)}`, 'Ab1/'],
  ])('hides %s', (_, code, secret) => {
    const shown = hideSecrets(code);
    expect(shown).toContain(HIDDEN);
    expect(shown).not.toContain(secret);
    expect(hideSecrets(shown)).toBe(shown);
  });

  it('leaves ordinary code as it is, so that it can be edited', () => {
    const code = [
      `const token = await getToken(user.id);`,
      `if (password === confirm) return;`,
      `<input type="password" name="password" />`,
      `{ type: 'password', tokenType: 'access_token' }`,
      'const url = `postgres://${user}:${password}@${host}`;',
      `export TOKEN=$(cat file)`,
      `constraint pk_users_accounts primary key (id)`,
      `authorization: basic functionality`,
      `const MAX_TOKENS = 1024;`,
      `see https://example.com:8080/a@b`,
    ].join('\n');
    expect(hideSecrets(code)).toBe(code);
  });
});
