import { describe, expect, it } from 'vitest';
import { addedLines, lineOf } from './passages.ts';

describe('finding quoted code', () => {
  const code = 'const a = 1;\n\nfunction run() {\n  call(a);\n\n  return a;\n}\n';
  it('ignores indentation and empty lines, not differences', () => {
    expect(lineOf('function run() {\ncall(a);\nreturn a;', code)).toBe(3);
    expect(lineOf('  call(a);', code)).toBe(4);
    expect(lineOf('return a', code)).toBe(6);
    expect(lineOf('function run() {\n  return a;', code)).toBeNull();
    expect(lineOf('call(b);', code)).toBeNull();
  });
  it('does not accept a quotation that could be anywhere', () => {
    expect(lineOf('}', code)).toBeNull();
    expect(lineOf('', code)).toBeNull();
  });
});

it('numbers added lines as in the new file, whatever the lines contain', () => {
  const patch = `diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1,3 +1,4 @@
 one
-two
+++ b/other.js
+@@ -1 +9 @@
 three
@@ -10 +11 @@ function
-ten
+eleven
\\ No newline at end of file
diff --git a/gone.js b/gone.js
--- a/gone.js
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/new.js b/new.js
--- /dev/null
+++ b/new.js
@@ -0,0 +1,2 @@
+x
+y
`;
  expect(addedLines(patch)).toEqual({ 'a.js': [2, 3, 11], 'new.js': [1, 2] });
});
