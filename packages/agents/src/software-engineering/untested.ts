import { defineTool } from '@platform/agent-runtime';
import { codeReview, type CodeReview } from '@platform/contracts';
import { z } from 'zod';
import {
  listImports,
  resolver,
  targetsOf,
  type ImportLine,
  type PackageFolder,
  type SourceFile,
} from '../shared/imports.ts';
import type { SandboxAdapter } from '../shared/repository.ts';
import { isTestFile } from '../shared/secrets.ts';

type Untested = NonNullable<CodeReview['untested']>;

const MAX_LISTED = 20;
/** Settings of tools, and files too short to hold much that could go wrong. */
const IS_MINOR = /\.config\.[cm]?[jt]s$/;
const MIN_LINES = 10;

/**
 * Files that no test reaches, directly or through what it imports. In doubt a file counts as reached,
 * because calling tested code untested would waste a person's time.
 */
export function untestedOf(
  files: SourceFile[],
  imports: ImportLine[],
  packages: PackageFolder[],
): Untested {
  const paths = files.map(({ path }) => path);
  const resolve = resolver(new Set(paths), packages);
  const names = new Map(packages.map(({ name, folder }) => [name, folder]));
  /** What a package offers under its name. Without a plain entry it could be any of its files. */
  const filesOf = (wanted: string, folder: string) => {
    const inside = paths.filter((path) => !folder || path.startsWith(`${folder}/`));
    const entry = new RegExp(`^(src/)?index\\.[cm]?[jt]sx?$`);
    const entries = inside.filter((path) =>
      entry.test(folder ? path.slice(folder.length + 1) : path),
    );
    return names.has(wanted) && entries.length ? entries : inside;
  };
  const needs = new Map<string, Set<string>>();
  const neededBy = new Map<string, number>();
  for (const line of imports) {
    const from = needs.get(line.file) ?? new Set<string>();
    needs.set(line.file, from);
    for (const { wanted } of targetsOf(line)) {
      const target = resolve(line.file, wanted);
      if (typeof target === 'string') continue;
      const found = 'path' in target ? [target.path] : filesOf(wanted, target.folder);
      for (const path of found) {
        if (from.has(path)) continue;
        from.add(path);
        if (!isTestFile(line.file)) neededBy.set(path, (neededBy.get(path) ?? 0) + 1);
      }
    }
  }
  const tests = paths.filter(isTestFile);
  const reached = new Set(tests);
  // The set grows while it is walked.
  for (const path of reached) for (const next of needs.get(path) ?? []) reached.add(next);
  const left = files
    .filter(({ path, lines }) => !reached.has(path) && !IS_MINOR.test(path) && lines >= MIN_LINES)
    .map((file) => ({ ...file, neededBy: neededBy.get(file.path) ?? 0 }))
    .toSorted((a, b) => b.neededBy - a.neededBy || b.lines - a.lines);
  return { tests: tests.length, total: left.length, files: left.slice(0, MAX_LISTED) };
}

export const untestedTool = (sandbox: SandboxAdapter) =>
  defineTool({
    name: 'repository.untested',
    version: '1',
    permission: 'execution:run',
    risk: 'low',
    effect: 'reads',
    description: 'Lists the source files that no test reaches through its imports.',
    input: z.object({ sandboxId: z.string() }),
    output: codeReview.shape.untested.unwrap(),
    repeatable: true,
    timeoutMs: 4 * 60_000,
    maxOutputBytes: 50_000,
    maxPerMinute: 10,
    target: () => 'the import lines',
    async execute({ sandboxId }, { signal }) {
      const { files, imports, packages } = await listImports(sandbox, sandboxId, signal);
      return untestedOf(files, imports, packages);
    },
  });
