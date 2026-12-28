import { describe, expect, it } from 'vitest';
import { circles, diagramOf, structureOf, targetsOf, tidyPath } from './structure.ts';

const file = (path: string, lines = 10) => ({ path, lines });
const from = (name: string, ...texts: string[]) => texts.map((text) => ({ file: name, text }));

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

describe('the structure', () => {
  it('finds files that need each other in a circle, but not when only types are shared', () => {
    const files = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts'].map((p) => file(p));
    const imports = [
      ...from('src/a.ts', `import { b } from './b.js';`),
      ...from('src/b.ts', `import { c } from './c';`),
      ...from('src/c.ts', `import { a } from './a.ts';`),
      ...from('src/d.ts', `import type { E } from './e.ts';`),
      ...from('src/e.ts', `import { d } from './d.ts';`),
    ];
    expect(structureOf(files, imports, []).fileCircles).toEqual([
      ['src/a.ts', 'src/b.ts', 'src/c.ts'],
    ]);
  });

  it('sees that an import over several lines is for types', () => {
    const files = [file('a.ts'), file('b.ts')];
    const back = from('b.ts', `import { a } from './a.ts';`);
    const types = from('a.ts', 'import type {', `} from './b.ts';`);
    expect(structureOf(files, [...types, ...back], []).fileCircles).toEqual([]);
    const values = from('a.ts', `} from './b.ts';`);
    expect(structureOf(files, [...values, ...back], []).fileCircles).toHaveLength(1);
  });

  it('counts between the packages of a workspace, whose names can begin alike', () => {
    const files = [
      file('apps/web/src/x.ts', 5),
      file('libs/ui/index.ts', 7),
      file('libs/ui-kit/index.ts'),
    ];
    const packages = [
      { name: 'root', folder: '' },
      { name: '@acme/web', folder: 'apps/web' },
      { name: '@acme/ui', folder: 'libs/ui' },
      { name: '@acme/ui-kit', folder: 'libs/ui-kit' },
    ];
    const imports = [
      ...from(
        'apps/web/src/x.ts',
        `import a from '@acme/ui-kit';`,
        `import b from '@acme/ui-kit/b';`,
      ),
      ...from('apps/web/src/x.ts', `import c from '@acme/ui';`, `import d from 'react';`),
      ...from('libs/ui/index.ts', `import x from '@acme/web';`),
    ];
    const { components, componentCircles } = structureOf(files, imports, packages);
    expect(components.find(({ name }) => name === 'apps/web')).toEqual({
      name: 'apps/web',
      files: 1,
      lines: 5,
      uses: [
        { name: 'libs/ui-kit', imports: 2 },
        { name: 'libs/ui', imports: 1 },
      ],
    });
    expect(componentCircles).toEqual([['apps/web', 'libs/ui']]);
  });

  it('follows Python packages and the usual short forms of a source folder', () => {
    const files = [
      'app/__init__.py',
      'app/db.py',
      'app/api/views.py',
      'web/src/lib/x.ts',
      'web/src/y.tsx',
    ];
    const imports = [
      ...from('app/api/views.py', 'from ..db import connect'),
      ...from('app/db.py', 'from app.api.views import index'),
      ...from('web/src/y.tsx', `import { x } from '@/lib/x';`),
    ];
    const result = structureOf(
      files.map((p) => file(p)),
      imports,
      [{ name: 'web', folder: 'web' }],
    );
    expect(result.fileCircles).toEqual([['app/api/views.py', 'app/db.py']]);
    expect(result.mostNeeded.map(({ path }) => path)).toContain('web/src/lib/x.ts');
  });

  it('counts imports that lead nowhere, but not pictures and styles', () => {
    const imports = from(
      'a.ts',
      `import x from './gone';`,
      `import './a.css';`,
      `import p from './p.svg';`,
    );
    expect(structureOf([file('a.ts')], imports, []).unresolved).toBe(1);
  });

  it('stands a very long chain and an empty repository', () => {
    const chain = Array.from(
      { length: 50_000 },
      (_, i) => [`${i}`, new Set([`${i + 1}`])] as const,
    );
    expect(circles(new Map(chain))).toEqual([]);
    expect(structureOf([], [], [])).toMatchObject({ files: 0, components: [], fileCircles: [] });
  });
});

it('draws a diagram in which a name cannot add anything of its own', () => {
  const text = diagramOf([
    { name: 'a"] --> evil\nclick c1 "https://x"', uses: [{ name: 'b', imports: 2 }] },
    { name: 'b', uses: [{ name: 'left out', imports: 1 }] },
  ]);
  expect(text.split('\n')).toHaveLength(4);
  expect(text).toContain('c1 -->|2| c2');
  expect(text).not.toContain('"] --> evil');
});
