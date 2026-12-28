/**
 * How the files of a repository depend on each other, read from its import lines. Code counts here, no
 * model: a circle or a file that everything needs is a fact, and whether it matters is a judgement.
 */

import type { ArchitectureReport } from '@platform/contracts';

export interface SourceFile {
  path: string;
  lines: number;
}
export interface ImportLine {
  file: string;
  text: string;
}
export interface PackageFolder {
  name: string;
  /** Empty for the root of the repository. */
  folder: string;
}
export type Structure = ArchitectureReport['structure'];
export type Component = Structure['components'][number];

const EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'];
const MOST = 10;
const MAX_CIRCLES = 20;
const MAX_IN_CIRCLE = 30;
const MAX_COMPONENTS = 40;

const folderOf = (path: string) => path.split('/').slice(0, -1).join('/');

/** `a/b/../c/./d` without the detours. Undefined if it leaves the repository. */
export function tidyPath(path: string): string | undefined {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

const SCRIPT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(?:"([^"\n]+)"|'([^'\n]+)')/;
const COMMENT = /^\s*(?:\/\/|\*|\/\*)/;
/** Gone after compiling, so such an import cannot cause a circle at run time. */
const TYPES_ONLY = /^\s*(?:import|export)\s+type\b/;
const PYTHON = /^\s*(?:from\s+(\.*[\w.]*)\s+import\s+(.+)|import\s+(.+))$/;

interface Target {
  /** What stands in the line, such as `./a.js`, `@acme/db/schema` or `..models`. */
  wanted: string;
  isType: boolean;
}
export function targetsOf({ file, text }: ImportLine): Target[] {
  if (!file.endsWith('.py')) {
    const [, double, single] = (!COMMENT.test(text) && SCRIPT.exec(text)) || [];
    const wanted = double ?? single;
    return wanted ? [{ wanted, isType: TYPES_ONLY.test(text) }] : [];
  }
  const [, from, names = '', modules] = PYTHON.exec(text.replace(/#.*$/, '').trimEnd()) ?? [];
  const list = (all: string) =>
    all
      .replace(/[()]/g, '')
      .split(',')
      .flatMap((item) => item.trim().split(/\s+as\s+/)[0] || []);
  if (modules) return list(modules).map((wanted) => ({ wanted, isType: false }));
  if (!from) return [];
  // `from . import a` names files, `from .a import b` mostly names what is inside one.
  const inside = list(names).map((name) => `${from}${from.endsWith('.') ? '' : '.'}${name}`);
  return [...(/[^.]/.test(from) ? [from] : []), ...inside].map((wanted) => ({
    wanted,
    isType: false,
  }));
}

function resolver(files: Set<string>, packages: PackageFolder[]) {
  const first = (candidates: (string | undefined)[]) =>
    candidates.find((path) => path !== undefined && files.has(path));
  const script = (path: string | undefined) => {
    if (path === undefined) return undefined;
    // TypeScript is often imported under the name it has after compiling.
    const bare = path.replace(/\.[mc]?jsx?$/, '');
    const endings = EXTENSIONS.flatMap((ending) => [`${bare}.${ending}`, `${path}.${ending}`]);
    const index = EXTENSIONS.map((ending) => tidyPath(`${path}/index.${ending}`));
    return first([path, ...endings, ...index]);
  };
  const python = (file: string, wanted: string) => {
    const [, dots = '', rest = ''] = /^(\.*)(.*)$/.exec(wanted) ?? [];
    const path = rest.replaceAll('.', '/');
    const roots = dots
      ? [`${folderOf(file)}/${'../'.repeat(dots.length - 1)}`]
      : ['', 'src/', `${folderOf(file)}/`];
    return first(
      roots.flatMap((root) => [
        tidyPath(`${root}${path}.py`),
        tidyPath(`${root}${path}/__init__.py`),
      ]),
    );
  };
  // The longest name first, so that `@a/b-c` is not taken for `@a/b`.
  const named = packages
    .filter(({ name }) => name)
    .toSorted((a, b) => b.name.length - a.name.length);
  return (
    file: string,
    wanted: string,
  ): { path: string } | { folder: string } | 'lost' | 'outside' => {
    if (file.endsWith('.py')) {
      const path = python(file, wanted);
      return path ? { path } : 'outside';
    }
    if (wanted.startsWith('.')) {
      const path = script(tidyPath(`${folderOf(file)}/${wanted}`));
      // Pictures and styles are not part of this.
      const isCode = !/\.(?!(?:[mc]?[jt]sx?)$)\w+$/.test(wanted.split('/').at(-1)!);
      return path ? { path } : isCode ? 'lost' : 'outside';
    }
    const own = named.find(({ name }) => wanted === name || wanted.startsWith(`${name}/`));
    if (own) return { folder: own.folder };
    // The usual short forms for the source folder of the package the file is in.
    const short = /^[@~]\/(.+)$/.exec(wanted)?.[1];
    if (!short) return 'outside';
    const home = packages
      .filter(({ folder }) => folder === '' || file.startsWith(`${folder}/`))
      .toSorted((a, b) => b.folder.length - a.folder.length)[0]?.folder;
    const base = home ? `${home}/` : '';
    const path = script(`${base}src/${short}`) ?? script(`${base}${short}`);
    return path ? { path } : 'outside';
  };
}

/** Groups of nodes that all reach each other, the largest first. Without recursion, as chains can be long. */
export function circles(graph: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const order: string[] = [];
  const seen = new Set<string>();
  for (const start of graph.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [{ node: start, next: [...(graph.get(start) ?? [])] }];
    while (stack.length) {
      const top = stack.at(-1)!;
      const node = top.next.pop();
      if (node === undefined) {
        order.push(top.node);
        stack.pop();
      } else if (!seen.has(node)) {
        seen.add(node);
        stack.push({ node, next: [...(graph.get(node) ?? [])] });
      }
    }
  }
  const reversed = new Map<string, string[]>();
  for (const [from, all] of graph) {
    for (const to of all) reversed.set(to, [...(reversed.get(to) ?? []), from]);
  }
  const taken = new Set<string>();
  const found: string[][] = [];
  for (const start of order.toReversed()) {
    if (taken.has(start)) continue;
    taken.add(start);
    const group = [start];
    // The list grows while it is walked.
    for (const node of group) {
      for (const from of reversed.get(node) ?? []) {
        if (taken.has(from)) continue;
        taken.add(from);
        group.push(from);
      }
    }
    if (group.length > 1) found.push(group.toSorted());
  }
  return found.toSorted((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!));
}

export function structureOf(
  files: SourceFile[],
  imports: ImportLine[],
  packages: PackageFolder[],
): Structure {
  const folders = packages
    .map(({ folder }) => folder)
    .filter(Boolean)
    .toSorted((a, b) => b.length - a.length);
  /** A package of a workspace, else the first two folders: `src/auth/login.ts` belongs to `src/auth`. */
  const componentOf = (path: string) =>
    folders.find((folder) => path.startsWith(`${folder}/`)) ??
    (folderOf(path).split('/').slice(0, 2).join('/') || '.');

  const resolve = resolver(new Set(files.map(({ path }) => path)), packages);
  const graph = new Map(files.map(({ path }) => [path, new Set<string>()]));
  const strict = new Map(files.map(({ path }) => [path, new Set<string>()]));
  const between = new Map<string, Map<string, number>>();
  let unresolved = 0;
  // An import over several lines says at its beginning that it is for types, and at its end from where.
  let openTypes: string | undefined;
  for (const line of imports) {
    const from = graph.get(line.file);
    if (!from) continue;
    const targets = targetsOf(line);
    const isEnd = openTypes === line.file && /^\s*}/.test(line.text);
    openTypes = !targets.length && TYPES_ONLY.test(line.text) ? line.file : undefined;
    for (const { wanted, isType: saysType } of targets) {
      const isType = saysType || isEnd;
      const target = resolve(line.file, wanted);
      if (target === 'lost') unresolved++;
      if (typeof target === 'string') continue;
      if ('path' in target) {
        if (target.path === line.file) continue;
        from.add(target.path);
        if (!isType) strict.get(line.file)!.add(target.path);
      }
      const own = componentOf(line.file);
      const other = 'path' in target ? componentOf(target.path) : target.folder || '.';
      if (own === other) continue;
      const uses = between.get(own) ?? new Map<string, number>();
      between.set(own, uses.set(other, (uses.get(other) ?? 0) + 1));
    }
  }

  const neededBy = new Map<string, number>();
  for (const all of graph.values()) {
    for (const path of all) neededBy.set(path, (neededBy.get(path) ?? 0) + 1);
  }
  const components = new Map<string, Component>();
  for (const { path, lines } of files) {
    const name = componentOf(path);
    const component = components.get(name) ?? { name, files: 0, lines: 0, uses: [] };
    component.files++;
    component.lines += lines;
    components.set(name, component);
  }
  for (const component of components.values()) {
    component.uses = [...(between.get(component.name) ?? [])]
      .map(([name, count]) => ({ name, imports: count }))
      .sort((a, b) => b.imports - a.imports);
  }
  const top = <T>(all: T[], size: (item: T) => number, most = MOST) =>
    all.toSorted((a, b) => size(b) - size(a)).slice(0, most);
  const short = (all: string[][]) =>
    all.slice(0, MAX_CIRCLES).map((circle) => circle.slice(0, MAX_IN_CIRCLE));
  return {
    files: files.length,
    lines: files.reduce((sum, { lines }) => sum + lines, 0),
    components: top([...components.values()], ({ lines }) => lines, MAX_COMPONENTS),
    unlisted: Math.max(0, components.size - MAX_COMPONENTS),
    fileCircles: short(circles(strict)),
    componentCircles: short(
      circles(new Map([...between].map(([name, uses]) => [name, new Set(uses.keys())]))),
    ),
    mostNeeded: top(
      [...neededBy].map(([path, by]) => ({ path, by })),
      ({ by }) => by,
    ),
    mostNeeding: top(
      [...graph].map(([path, all]) => ({ path, needs: all.size })),
      ({ needs }) => needs,
    ).filter(({ needs }) => needs > 0),
    largest: top(files, ({ lines }) => lines),
    unresolved,
  };
}

/** The components as a Mermaid flowchart. Names come from the repository, so only plain ones are kept as they are. */
export function diagramOf(components: Pick<Component, 'name' | 'uses'>[]): string {
  const ids = new Map(components.map(({ name }, index) => [name, `c${index + 1}`]));
  const label = (name: string) => name.replace(/[^\w./@ -]/g, '_');
  return [
    'flowchart TD',
    ...components.map(({ name }) => `  ${ids.get(name)!}["${label(name)}"]`),
    ...components.flatMap(({ name, uses }) =>
      uses.flatMap((use) => {
        const to = ids.get(use.name);
        return to ? [`  ${ids.get(name)!} -->|${use.imports}| ${to}`] : [];
      }),
    ),
  ].join('\n');
}
