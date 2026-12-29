import { describe, expect, it } from 'vitest';
import { readListing, targetsOf, tidyPath } from './imports.ts';

it('reads sizes, imports and names of packages, and leaves out what was not written there', () => {
  const sizes =
    '  12 src/a.ts\n   3 src/é "b".ts\n   9 src/a.test.ts\n  40 vendor/x.js\n  64 total\n';
  const imports = "src/a.ts\t1\timport './b';\nsrc/a.test.ts\t1\timport './a';\nbroken line\n";
  const names =
    'package.json\t2\t"name": "root"\npackage.json\t9\t"name": "the author"\nnot-package.json\t1\t"name": "x"\nlibs/a/package.json\t1\t"name":"@x/a"\n';
  expect(readListing(sizes, imports, names)).toEqual({
    files: [
      { path: 'src/a.ts', lines: 12 },
      { path: 'src/é "b".ts', lines: 3 },
      { path: 'src/a.test.ts', lines: 9 },
    ],
    imports: [
      { file: 'src/a.ts', text: "import './b';" },
      { file: 'src/a.test.ts', text: "import './a';" },
    ],
    packages: [
      { name: 'root', folder: '' },
      { name: '@x/a', folder: 'libs/a' },
    ],
  });
});

describe('import lines', () => {
  it.each([
    ['a.ts', `import { b } from './b.ts';`, ['./b.ts']],
    ['a.ts', `} from "../c";`, ['../c']],
    ['a.ts', `export * from './d';`, ['./d']],
    ['a.ts', `import './side-effect.ts';`, ['./side-effect.ts']],
    ['a.js', `const x = require('./e');`, ['./e']],
    ['a.js', `const x = await import('./f.js');`, ['./f.js']],
    ['a.ts', `// import { old } from './old';`, []],
    ['a.ts', `const text = 'the date from which it counts';`, []],
    ['a.py', 'from .models import User, Order as O', ['.models', '.models.User', '.models.Order']],
    ['a.py', 'from . import views', ['.views']],
    ['a.py', 'import app.db, os  # the database', ['app.db', 'os']],
  ])('%s: %s', (name, text, wanted) => {
    expect(targetsOf({ file: name, text }).map((target) => target.wanted)).toEqual(wanted);
  });

  it('never leads out of the repository', () => {
    expect(tidyPath('src/a/../b/./c')).toBe('src/b/c');
    expect(tidyPath('src/../../etc/passwd')).toBeUndefined();
  });
});
