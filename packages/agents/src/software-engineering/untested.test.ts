import { expect, it } from 'vitest';
import { untestedOf } from './untested.ts';

const file = (path: string, lines = 50) => ({ path, lines });
const from = (name: string, ...wanted: string[]) =>
  wanted.map((path) => ({ file: name, text: `import x from '${path}';` }));

it('lists what no test reaches, the most needed first', () => {
  const files = ['a.ts', 'b.ts', 'lone.ts', 'core.ts', 'x.ts', 'a.test.ts'].map((p) =>
    file(`src/${p}`),
  );
  const imports = [
    ...from('src/a.test.ts', './a.js'),
    ...from('src/a.ts', './b'),
    ...from('src/lone.ts', './core'),
    ...from('src/x.ts', './core'),
  ];
  const result = untestedOf(
    [...files, file('src/tiny.ts', 3), file('vite.config.ts')],
    imports,
    [],
  );
  expect(result).toEqual({
    tests: 1,
    total: 3,
    files: [
      { path: 'src/core.ts', lines: 50, neededBy: 2 },
      { path: 'src/lone.ts', lines: 50, neededBy: 0 },
      { path: 'src/x.ts', lines: 50, neededBy: 0 },
    ],
  });
});

it('follows a package by its name to its entry, and gives the benefit of the doubt without one', () => {
  const packages = [
    { name: '@x/db', folder: 'db' },
    { name: '@x/ui', folder: 'ui' },
  ];
  const files = [
    'db/src/index.ts',
    'db/src/used.ts',
    'db/src/unused.ts',
    'ui/lib/button.ts',
    'app/tests/all.ts',
  ];
  const imports = [
    ...from('app/tests/all.ts', '@x/db', '@x/ui'),
    ...from('db/src/index.ts', './used'),
  ];
  const { files: left } = untestedOf(
    files.map((p) => file(p)),
    imports,
    packages,
  );
  expect(left.map(({ path }) => path)).toEqual(['db/src/unused.ts']);
});

it('says when there are no tests at all', () => {
  expect(untestedOf([file('src/a.ts')], [], [])).toMatchObject({ tests: 0, total: 1 });
  expect(untestedOf([], [], [])).toEqual({ tests: 0, total: 0, files: [] });
});
