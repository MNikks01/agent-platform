/**
 * How the files of a repository depend on each other, read from its import lines. Code counts here, no
 * model: a circle or a file that everything needs is a fact, and whether it matters is a judgement.
 */

import type { ArchitectureReport } from '@platform/contracts';

import {
  folderOf,
  resolver,
  targetsOf,
  TYPES_ONLY,
  type ImportLine,
  type PackageFolder,
  type SourceFile,
} from '../shared/imports.ts';

export type Structure = ArchitectureReport['structure'];
export type Component = Structure['components'][number];

const MOST = 10;
const MAX_CIRCLES = 20;
const MAX_IN_CIRCLE = 30;
const MAX_COMPONENTS = 40;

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
