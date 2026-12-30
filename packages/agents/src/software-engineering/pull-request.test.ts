import { expect, it } from 'vitest';
import { createEngineeringAgent } from './engineering.ts';
import { describePullRequest, unfitForPullRequest } from './pull-request.ts';

const patchOf = (header: string, body = '@@ -1 +1 @@\n-a\n+b\n') => `${header}\n${body}`;
const PLAIN = 'diff --git a/a.js b/a.js\nindex 1..2 100644\n--- a/a.js\n+++ b/a.js';

it('takes changes of ordinary files only', () => {
  for (const good of [
    patchOf(PLAIN),
    patchOf('diff --git a/a b/a\nnew file mode 100644\nindex 0..2\n--- /dev/null\n+++ b/a'),
    patchOf('diff --git a/a b/a\ndeleted file mode 100644\nindex 1..0\n--- a/a\n+++ /dev/null'),
    // Lines of a file, not of the header.
    patchOf(PLAIN, '@@ -1 +1 @@\n-old mode 100755\n+Binary files differ\n'),
  ]) {
    expect(unfitForPullRequest(good), good).toBeUndefined();
  }
  for (const bad of [
    patchOf('diff --git a/a b/a\nold mode 100644\nnew mode 100755'),
    patchOf('diff --git a/a b/a\nnew file mode 120000\nindex 0..2'),
    patchOf('diff --git a/a b/a\nindex 1..2 100755\n--- a/a\n+++ b/a'),
    'diff --git a/a.png b/a.png\nindex 1..2 100644\nBinary files a/a.png and b/a.png differ\n',
    patchOf('diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\nindex 1..2 100644'),
  ]) {
    expect(unfitForPullRequest(bad), bad).toBeTypeOf('string');
  }
});

it('keeps the words of the model from calling people, closing issues or leaving their block', () => {
  const { title, body } = describePullRequest(
    {
      summary: 'Fixes #12.\n```\n@everyone look, closes https://github.com/a/b/issues/7 and GH-9',
      warnings: ['Removes 1 test from a.test.js.'],
      concerns: [],
      reproduced: true,
    },
    `Fix #3 for @sam ${'very '.repeat(30)}\nsecond line`,
  );
  expect(title).toMatch(/^Fix # 3 for sam very .*…$/);
  expect(title.length).toBeLessThanOrEqual(72);
  const [, block] = /\n````text\n([\s\S]*)\n````$/.exec(body)!;
  expect(block).toContain('@everyone');
  expect(block).toContain('Removes 1 test');
  expect(body).not.toMatch(/#\d|issues\/\d|GH-\d/);
  expect(body.replace(block!, '')).not.toContain('@');
});

it('opens no pull request for a review', () => {
  const { input } = createEngineeringAgent();
  const given = {
    repository: 'https://github.com/a/b',
    task: 'Look at the errors',
    kind: 'review',
  };
  expect(input.safeParse(given).success).toBe(true);
  expect(input.safeParse({ ...given, pullRequest: true }).success).toBe(false);
});
