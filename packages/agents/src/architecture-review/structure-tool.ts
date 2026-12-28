import { defineTool, ToolError } from '@platform/agent-runtime';
import { architectureReport } from '@platform/contracts';
import { z } from 'zod';
import { createSandboxShell, quote, type SandboxAdapter } from '../shared/repository.ts';
import { isTestFile } from '../shared/secrets.ts';
import { structureOf, type ImportLine, type PackageFolder, type SourceFile } from './structure.ts';

const MAX_BYTES = 4_000_000;
const SOURCES = `'*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.jsx' '*.mjs' '*.cjs' '*.py'`;
const SPACE = '[[:space:]]*';
/** Lines that name another file, and the first line of an import over several lines. */
const IMPORTS = [
  `(from|import|require)${SPACE}\\(?${SPACE}['"]`,
  `^${SPACE}(from|import)[[:space:]]`,
  `^${SPACE}export[[:space:]]+type${SPACE}\\{`,
];
const NOT_OWN = /(^|\/)(node_modules|vendor|third_party|dist|build|\.next)\/|\.min\.js$|\.d\.ts$/;
/** Written in many projects, but not measured here. */
const OTHER = {
  go: 'Go',
  java: 'Java',
  kt: 'Kotlin',
  rs: 'Rust',
  rb: 'Ruby',
  php: 'PHP',
  cs: 'C#',
  swift: 'Swift',
  scala: 'Scala',
  c: 'C',
  cpp: 'C++',
  ex: 'Elixir',
  dart: 'Dart',
};

const isOwn = (path: string) => !NOT_OWN.test(path) && !isTestFile(path);

/** Reads what the commands below print. Git writes names unchanged only when asked for zero bytes, here tabs. Lines of any other form are skipped, as file names are free text. */
export function readListing(sizes: string, imports: string, names: string) {
  const files: SourceFile[] = [];
  for (const line of sizes.split('\n')) {
    const [, count, path] = /^\s*(\d+) (.+)$/.exec(line) ?? [];
    // `wc` adds a sum after each batch. A file of that name would have an ending.
    if (path && path !== 'total' && isOwn(path)) files.push({ path, lines: Number(count) });
  }
  const lines: ImportLine[] = [];
  for (const line of imports.split('\n')) {
    const [, file, text] = /^([^\t]+)\t\d+\t(.*)$/.exec(line) ?? [];
    if (file && isOwn(file)) lines.push({ file, text: text! });
  }
  const packages = new Map<string, PackageFolder>();
  for (const line of names.split('\n')) {
    const [, file, name] = /^([^\t]+)\t\d+\t"name"\s*:\s*"([^"]+)"$/.exec(line) ?? [];
    // The first name in the file is the package's own.
    if (!file || !/(^|\/)package\.json$/.test(file) || !isOwn(file) || packages.has(file)) continue;
    packages.set(file, { name: name!, folder: file.split('/').slice(0, -1).join('/') });
  }
  return { files, imports: lines, packages: [...packages.values()] };
}

export function structureTool(sandbox: SandboxAdapter) {
  const { run, inRepo } = createSandboxShell(sandbox);
  return defineTool({
    name: 'repository.structure',
    version: '1',
    permission: 'execution:run',
    risk: 'low',
    effect: 'reads',
    description: 'Counts how the source files of a repository depend on each other.',
    input: z.object({ sandboxId: z.string() }),
    output: z.object({
      structure: architectureReport.shape.structure,
      isCut: z.boolean(),
      otherLanguages: z.array(z.string()),
    }),
    repeatable: true,
    timeoutMs: 4 * 60_000,
    maxOutputBytes: 500_000,
    maxPerMinute: 10,
    target: () => 'the import lines',
    async execute({ sandboxId }, { signal }) {
      let isCut = false;
      const list = async (script: string) => {
        const { exitCode, output } = await run(sandboxId, inRepo(script), signal, {
          maxBytes: MAX_BYTES,
        });
        // 1: nothing was found.
        if (exitCode > 1) throw new ToolError('STRUCTURE_FAILED', output.slice(-400).trim());
        isCut ||= Buffer.byteLength(output) >= MAX_BYTES;
        return output;
      };
      const listing = readListing(
        await list(`{ git ls-files -z -- ${SOURCES} | xargs -0 -r wc -l 2>/dev/null; true; }`),
        await list(
          `git grep -znIE ${IMPORTS.map((pattern) => `-e ${quote(pattern)}`).join(' ')} -- ${SOURCES} | tr '\\0' '\\t' | cut -c1-600; exit \${PIPESTATUS[0]}`,
        ),
        await list(
          `git grep -znIoE '"name"[[:space:]]*:[[:space:]]*"[^"]+"' -- '*package.json' | tr '\\0' '\\t'; exit \${PIPESTATUS[0]}`,
        ),
      );
      const endings = await list(
        `git ls-files | sed -n 's/.*\\.\\([a-z]*\\)$/\\1/p' | sort -u | head -n 500`,
      );
      return {
        structure: structureOf(listing.files, listing.imports, listing.packages),
        isCut,
        otherLanguages: endings
          .split('\n')
          .flatMap((ending) =>
            Object.hasOwn(OTHER, ending) ? OTHER[ending as keyof typeof OTHER] : [],
          ),
      };
    },
  });
}
