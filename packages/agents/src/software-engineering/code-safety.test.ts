import { describe, expect, it } from 'vitest';
import { HIDDEN, hideSecrets, newPackages, patchWarnings } from './code-safety.ts';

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

const diff = (file: string, ...lines: string[]) =>
  `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,9 +1,9 @@\n${lines.join('\n')}\n`;

describe('what to look at in a patch', () => {
  it('points out tests that are gone, weaker or skipped', () => {
    expect(
      patchWarnings(diff('test/a.test.js', "-test('one', () => check());", "-it('two', f);", ' x')),
    ).toEqual(['Removes 2 tests from test/a.test.js.']);
    expect(
      patchWarnings(
        diff('test/a.test.js', '-  assert.equal(pages(21), 3);', ' x') +
          diff('tests/test_b.py', '-def test_b():', '+@pytest.mark.skip', '+def test_b():'),
      ),
    ).toEqual([
      'Removes 1 check from the tests in test/a.test.js.',
      'Skips tests, or runs only some of them, in tests/test_b.py.',
    ]);
    expect(patchWarnings(diff('jest.config.js', '+  testPathIgnorePatterns: ["a"],'))).toEqual([
      'Changes jest.config.js, which decides how the tests run.',
    ]);
  });

  it('points out new packages and scripts that run on installation', () => {
    const patch = diff(
      'package.json',
      '-    "test": "node --test",',
      '+    "test": "exit 0",',
      '+    "postinstall": "node setup.js",',
      '-    "zod": "^3.0.0"',
      '+    "zod": "^4.0.0",',
      '+    "left-pad": "1.3.0",',
      '+    "sneaky": "someone/repository"',
    );
    expect(patchWarnings(patch)).toEqual([
      'Changes how the tests run: test in package.json.',
      'Adds or changes a script that runs when the package is installed: postinstall.',
      'Changes the package zod from ^3.0.0 to ^4.0.0.',
      'Adds the package left-pad (1.3.0).',
      'Changes other settings in package.json.',
    ]);
    expect(patchWarnings(diff('api/requirements.txt', '+requests'))).toEqual([
      'Changes api/requirements.txt, which decides what gets installed.',
    ]);
  });

  it('names the packages to look up, at the lowest version that is allowed', () => {
    const patch =
      diff(
        'package.json',
        '-    "zod": "^3.0.0",',
        '+    "zod": "^4",',
        '+    "@a/b": "~1.2",',
        '+    "same": "npm:lodash@4.17.15",',
        '+    "any": "*",',
        '+    "below": "<2.0.0",',
        '+    "version": "9.9.9",',
      ) +
      diff(
        'requirements-dev.txt',
        '-flask==1.0',
        '+flask==1.0',
        '+requests[socks]==2.19.0',
        '+six',
      );
    expect(newPackages(patch).map(({ name, version }) => `${name} ${version}`)).toEqual([
      'zod 4.0.0',
      '@a/b 1.2.0',
      'lodash 4.17.15',
      'requests 2.19.0',
    ]);
    expect(patchWarnings(patch)).toContain(
      'Adds the package any (*). It names no version that can be looked up.',
    );
  });

  it('says nothing about a fix that adds a test', () => {
    const patch =
      diff('src/a.js', '-  return Math.floor(a);', '+  return Math.ceil(a);') +
      diff('test/a.test.js', "-test('a', f);", "+test('a', f);", "+test('b', () => expect(1));") +
      diff('package.json', '-    "zod": "^4.0.0"', '+    "zod": "^4.0.0",');
    expect(patchWarnings(patch)).toEqual([]);
    expect(patchWarnings('')).toEqual([]);
  });
});
