import { expect, it } from 'vitest';
import { readListing } from './structure-tool.ts';

it('reads sizes, imports and names of packages, and leaves out what is not the source itself', () => {
  const sizes =
    '  12 src/a.ts\n   3 src/é "b".ts\n   9 src/a.test.ts\n  40 vendor/x.js\n  64 total\n';
  const imports = "src/a.ts\t1\timport './b';\nsrc/a.test.ts\t1\timport './a';\nbroken line\n";
  const names =
    'package.json\t2\t"name": "root"\npackage.json\t9\t"name": "the author"\nnot-package.json\t1\t"name": "x"\nlibs/a/package.json\t1\t"name":"@x/a"\n';
  expect(readListing(sizes, imports, names)).toEqual({
    files: [
      { path: 'src/a.ts', lines: 12 },
      { path: 'src/é "b".ts', lines: 3 },
    ],
    imports: [{ file: 'src/a.ts', text: "import './b';" }],
    packages: [
      { name: 'root', folder: '' },
      { name: '@x/a', folder: 'libs/a' },
    ],
  });
});
