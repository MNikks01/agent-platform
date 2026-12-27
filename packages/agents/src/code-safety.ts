const TEST_FILE = /(^|\/)(tests?|specs?|__tests__)\/|(^|\/)test_[^/]*$|[._-](test|spec)\.[^/]+$/i;
export const isTestFile = (path: string) => TEST_FILE.test(path);

/** Stands in for a secret in what the model reads. */
export const HIDDEN = '[hidden: looks like a secret]';

const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN],
  // A line of a key whose first line is out of sight, also behind the file name of a search result.
  [/^((?:[^\s:]+:\d+:)?[+ -]?)[A-Za-z0-9+/]{60,76}={0,2}$/gm, `$1${HIDDEN}`],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, HIDDEN],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, HIDDEN],
  [/\bAIza[\w-]{35}/g, HIDDEN],
  [
    /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|npm|xox[abprs])[-_](?=[\w-]*\d)[\w-]{16,}/g,
    HIDDEN,
  ],
  // Not a template such as `postgres://${user}:${password}@host`.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]*:)[^\s@/${}<>'"`]+@/gi, `$1${HIDDEN}@`],
  // A quoted value under a telling name. It needs a digit or a symbol, so that code which only
  // mentions passwords (`type: 'password'`) stays readable.
  [
    /((?:password|passwd|pwd|secret|token|credentials?|(?:api|access|secret|private|encryption|signing)[-_]?key)["'\]]*(?:\s*:\s*\w+)?\s*(?:=>|[:=])\s*)(["'])(?=[^"'\s]*[\d!@#$%^&*+=])[^"'\s]{8,}(?:\2|$)/gim,
    `$1$2${HIDDEN}$2`,
  ],
  // NAME=value, as in .env files. `$NAME` and `$(command)` hold no secret themselves.
  [
    /(\b[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY|CREDENTIALS?)[A-Z0-9_]*=)(?!\$|\[hidden)["']?[^\s"'$]{6,}["']?/g,
    `$1${HIDDEN}`,
  ],
];

/**
 * Hides what looks like a credential in source code. Stricter than the filter for log lines, because
 * the model has to edit what it reads. A safety net, not a guarantee: a secret without a telling name
 * or shape stays.
 */
export const hideSecrets = (code: string) =>
  SECRETS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), code);

const DECLARES_TEST =
  /^\s*(?:(?:it|test)(?:\.\w+)*\s*\(|(?:async\s+)?def test_|func Test|#\[(?:\w+::)?test\]|@(?:Parameterized)?Test\b)/;
const CHECKS = /\b(?:assert\w*|expect|should)\b/;
const SKIPS =
  /\b(?:it|test|describe|suite)\.(?:skip|only|todo|fixme|fails)\b|\bx(?:it|test|describe)\s*\(|\bskip:\s*(?!false)|@(?:pytest\.mark\.|unittest\.)?(?:skip|xfail|Ignore|Disabled)|\bt\.Skip|#\[ignore/;

const TEST_SETTINGS =
  /(^|\/)((vitest|jest|playwright|karma|cypress)\.config\.[^/]+|pytest\.ini|tox\.ini|conftest\.py|\.mocharc[^/]*)$/;
const INSTALLS =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-(lock|workspace)\.yaml|yarn\.lock|\.npmrc|\.yarnrc(\.yml)?|requirements[^/]*\.txt|pyproject\.toml|setup\.(py|cfg)|(poetry|uv)\.lock|Pipfile(\.lock)?|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?|composer\.(json|lock)|pom\.xml|build\.gradle(\.kts)?)$/;
const RANGE =
  /^(?:[\^~<>=v\s]*\d|\*|latest$|(?:npm|file|link|workspace|github|https?|git(?:\+\w+)?):)/;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];

/** The `"name": "value"` lines, which is all a diff shows of a package.json. */
const entries = (lines: string[]) =>
  new Map(
    lines.flatMap((line) => {
      const [, name, value] = /^\s*"([^"]+)":\s*"((?:[^"\\]|\\.)*)"/.exec(line) ?? [];
      return name === undefined || value === undefined ? [] : [[name, value] as const];
    }),
  );

function manifestWarnings(file: string, added: string[], removed: string[]): string[] {
  const before = entries(removed);
  const warnings = [...entries(added)].flatMap(([name, value]) => {
    const old = before.get(name);
    if (old === value) return [];
    if (RANGE.test(value) && !['version', 'node', 'npm', 'pnpm', 'yarn'].includes(name)) {
      return old === undefined
        ? `Adds the package ${name} (${value}). It was not checked for known vulnerabilities.`
        : `Changes the package ${name} from ${old} to ${value}.`;
    }
    if (INSTALL_SCRIPTS.includes(name))
      return `Adds or changes a script that runs when the package is installed: ${name}.`;
    if (/^(pre|post)?test/.test(name)) return `Changes how the tests run: ${name} in ${file}.`;
    // Such as a package taken straight from a repository, which looks like any other text.
    return `Changes other settings in ${file}.`;
  });
  return [...new Set(warnings)];
}

function testWarnings(file: string, added: string[], removed: string[]): string[] {
  const lost = (pattern: RegExp) =>
    removed.filter((line) => pattern.test(line)).length -
    added.filter((line) => pattern.test(line)).length;
  const [tests, checks] = [lost(DECLARES_TEST), lost(CHECKS)];
  return [
    ...(tests > 0 ? [`Removes ${tests} ${tests === 1 ? 'test' : 'tests'} from ${file}.`] : []),
    ...(tests <= 0 && checks > 0
      ? [`Removes ${checks} ${checks === 1 ? 'check' : 'checks'} from the tests in ${file}.`]
      : []),
    ...(lost(SKIPS) < 0 ? [`Skips tests, or runs only some of them, in ${file}.`] : []),
  ];
}

/**
 * What a person should look at before using a patch: weaker tests, and new code that gets installed.
 * Read from the patch itself, so the model cannot leave it out. Counts lines, so a test that moved to
 * another file is reported as removed.
 */
export function patchWarnings(patch: string): string[] {
  // Lines of a file always start with a space, + or -, so this only matches headers.
  const files = patch.split(/^diff --git /m).slice(1);
  return files.flatMap((section) => {
    const start = section.search(/^@@/m);
    if (start < 0) return [];
    const header = section.slice(0, start);
    const file = (/^\+\+\+ "?b\/(.+?)"?\t?$/m.exec(header) ??
      /^--- "?a\/(.+?)"?\t?$/m.exec(header))?.[1];
    if (!file) return [];
    const lines = section.slice(start).split('\n');
    const starting = (sign: string) =>
      lines.filter((line) => line.startsWith(sign)).map((line) => line.slice(1));
    const [added, removed] = [starting('+'), starting('-')];
    if (/(^|\/)package\.json$/.test(file)) return manifestWarnings(file, added, removed);
    if (INSTALLS.test(file)) return [`Changes ${file}, which decides what gets installed.`];
    if (TEST_SETTINGS.test(file)) return [`Changes ${file}, which decides how the tests run.`];
    return isTestFile(file) ? testWarnings(file, added, removed) : [];
  });
}
