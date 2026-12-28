import { ToolError } from '@platform/agent-runtime';
import { createSandboxShell, quote, type SandboxAdapter } from './repository.ts';

/** Which files of a repository need which, read from their import lines. Nothing is run. */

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
const EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'];

export const folderOf = (path: string) => path.split('/').slice(0, -1).join('/');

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
export const TYPES_ONLY = /^\s*(?:import|export)\s+type\b/;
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

/** Finds the file of this repository that an import names, or the folder of its package. */
export function resolver(files: Set<string>, packages: PackageFolder[]) {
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
const isOwn = (path: string) => !NOT_OWN.test(path);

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

/** All of them, tests included. */
export async function listImports(sandbox: SandboxAdapter, sandboxId: string, signal: AbortSignal) {
  const { run, inRepo } = createSandboxShell(sandbox);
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
  return { ...listing, isCut, endings: endings.split('\n') };
}
