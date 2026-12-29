import { describe, expect, it } from 'vitest';
import { newPackages, patchWarnings } from './code-safety.ts';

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
