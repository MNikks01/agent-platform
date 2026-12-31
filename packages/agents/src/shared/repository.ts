import { defineTool, ToolError } from '@platform/agent-runtime';
import { commandResult } from '@platform/contracts';
import { z } from 'zod';
import { notConfigured } from './not-configured.ts';
import { addedLines, lineOf } from './passages.ts';
import { HIDDEN, hideSecrets } from './secrets.ts';

/**
 * Work on a repository inside a sandbox. Repository code is hostile code: everything here runs in a
 * machine that holds no secrets, can reach only the code host and package registries while it
 * installs, and nothing at all once repository code is tested.
 */
export interface SandboxAdapter {
  /** Starts a machine that may reach the code host and package registries. It ends by itself. */
  create: (options: { signal: AbortSignal }) => Promise<string>;
  /** Cuts it off from every network. There is no way back. */
  disconnect: (id: string, options: { signal: AbortSignal }) => Promise<void>;
  /** Runs a bash script in the home directory. A failing script is a result, not an error. */
  exec: (
    id: string,
    script: string,
    options: { signal: AbortSignal; timeoutMs: number },
  ) => Promise<{ exitCode: number; stdout: string }>;
  /** `path` is relative to the home directory. */
  write: (
    id: string,
    path: string,
    content: string,
    options: { signal: AbortSignal },
  ) => Promise<void>;
  /** Succeeds if it is already gone. */
  destroy: (id: string) => Promise<void>;
}

const MAX_OUTPUT = 16_000;
const MAX_PATCH = 200_000;
const MAX_FILE = 100_000;
const COMMAND_MS = 5 * 60_000;
const QUICK_MS = 60_000;

export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** Asked after a sandbox was cut off. The first ones are open while it installs. */
const PROBES = ['github.com', 'registry.npmjs.org', 'pypi.org', '1.1.1.1', '2606:4700:4700::1111'];
/** Prints every probe that answers. Bash opens the connection itself, so no program is needed. */
const PROBE = `for host in ${PROBES.join(' ')}; do
  (timeout 3 bash -c "exec 3<>/dev/tcp/$host/443" 2>/dev/null && echo "$host") &
done; wait`;
const PROCESSES = `cd /proc && echo [0-9]*`;
/** Ends what was not running before. Spared are this script, its helpers and what started them. */
const endOthers = (
  before: string,
) => `parent() { sed -n 's/^PPid:[[:space:]]*//p' /proc/$1/status 2>/dev/null; }
own=$(parent $PPID)
for round in 1 2 3; do
  for id in $(${PROCESSES}); do
    case " ${before.replace(/[^\d ]/g, ' ')} " in *" $id "*) continue;; esac
    up=$id
    while [ -n "$up" ] && [ "$up" -gt 1 ] && [ "$up" != "$own" ]; do up=$(parent $up); done
    [ "$up" = "$own" ] || kill -9 $id 2>/dev/null || sudo -n kill -9 $id 2>/dev/null
  done
done; true`;

const sandboxId = z.string();
export const path = z
  .string()
  .min(1)
  .max(500)
  .describe('Path relative to the repository root')
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !/[\0\n]/.test(value) &&
      !value.split('/').some((part) => part === '..' || part.toLowerCase() === '.git'),
    'Must be a file inside the repository',
  );
export const repositoryUrl = z
  .string()
  .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, 'Use https://github.com/owner/name');
export const gitRef = z.string().regex(/^[\w][\w./-]{0,199}$/, 'Use a branch, tag or commit');
const command = z.string().max(500);
const common = { version: '1', permission: 'execution:run', risk: 'low' } as const;

/** Versions 10 and 11 each read their own name. */
const PNPM_OFFLINE = [
  'export npm_config_manage_package_manager_versions=false',
  'export pnpm_config_pm_on_fail=ignore',
  'export pnpm_config_verify_deps_before_run=false',
].join('\n');

/** Runs scripts of this project, never of a person or a model. */
export function createSandboxShell(sandbox: SandboxAdapter) {
  /** Output is cut inside the sandbox, so a flood never reaches this process. */
  async function run(
    id: string,
    script: string,
    signal: AbortSignal,
    { timeoutMs = QUICK_MS, maxBytes = MAX_PATCH + 1 } = {},
  ) {
    const seconds = Math.ceil(timeoutMs / 1000);
    const wrapped = `set -o pipefail; timeout -k 5 ${seconds} bash -c ${quote(script)} 2>&1 | tail -c ${maxBytes}`;
    const { exitCode, stdout } = await sandbox.exec(id, wrapped, {
      signal,
      timeoutMs: timeoutMs + 15_000,
    });
    return { exitCode, output: stdout };
  }
  async function must(id: string, script: string, signal: AbortSignal, timeoutMs?: number) {
    const result = await run(id, script, signal, { timeoutMs });
    if (result.exitCode === 0) return result.output;
    throw new ToolError('REPOSITORY_FAILED', result.output.slice(-400).trim() || 'It failed');
  }
  return { run, must, inRepo: (script: string) => `cd ~/repo && ${script}` };
}

/** Opens repositories that not everybody may read. */
export interface RepositoryAccess {
  /** Null if the workspace has no connection, or it does not cover this repository. */
  readKey: (
    repository: string,
    context: { workspaceId: string; userId: string; signal: AbortSignal },
  ) => Promise<RepositoryKey | null>;
}
/** It opens one repository only, for reading, until it is revoked. */
export interface RepositoryKey {
  token: string;
  revoke: () => Promise<void>;
}
const publicOnly: RepositoryAccess = { readKey: () => Promise.resolve(null) };
type AccessContext = Parameters<RepositoryAccess['readKey']>[1];

/** Read by git from the environment of one script, so it is never written into the repository. */
const signIn = (token: string) => {
  const pair = Buffer.from(`x-access-token:${token}`).toString('base64');
  const settings = [
    'GIT_CONFIG_COUNT=1',
    'GIT_CONFIG_KEY_0=http.https://github.com/.extraheader',
    `GIT_CONFIG_VALUE_0=${quote(`Authorization: Basic ${pair}`)}`,
  ];
  return `export ${settings.join(' ')}\n`;
};

const missing = notConfigured('No sandbox service is set up here');
export const noSandbox: SandboxAdapter = {
  create: missing,
  disconnect: missing,
  exec: missing,
  write: missing,
  destroy: missing,
};

export function repositoryTools(sandbox: SandboxAdapter, access: RepositoryAccess = publicOnly) {
  const { run, must, inRepo } = createSandboxShell(sandbox);
  /** The key is gone again before anything of the repository can run. */
  async function signedIn<T>(
    repository: string,
    context: AccessContext,
    use: (setup: string) => Promise<T>,
  ): Promise<T> {
    const key = await access.readKey(repository, context);
    try {
      return await use(key ? signIn(key.token) : '');
    } finally {
      await key?.revoke();
    }
  }
  /** Runs one of the person's own commands. */
  async function userCommand(id: string, line: string, signal: AbortSignal) {
    const script = inRepo(`export CI=1 && { ${line}\n}`);
    const { exitCode, output } = await run(id, script, signal, { timeoutMs: COMMAND_MS });
    const note = exitCode === 124 ? `\nStopped after ${COMMAND_MS / 60_000} minutes.` : '';
    return { exitCode, output: hideSecrets(output).slice(-MAX_OUTPUT) + note };
  }
  /** Tests run without a network. There pnpm would wait minutes for a version or a package to come. */
  const testCommand = (id: string, line: string, signal: AbortSignal) =>
    userCommand(id, `${PNPM_OFFLINE}\n${line}`, signal);
  /**
   * Installs, then cuts the sandbox off. A package can leave a program behind that waits for its
   * moment, so those are ended. That the network is gone is tried out and not taken on trust. The
   * wall itself is the provider's, outside the sandbox: a hostile package could fake this answer.
   */
  async function installAndCutOff(id: string, line: string, signal: AbortSignal) {
    const before = await must(id, PROCESSES, signal);
    const result = line ? await userCommand(id, line, signal) : { exitCode: 0, output: '' };
    await sandbox.disconnect(id, { signal });
    if (line) await must(id, endOthers(before), signal);
    const open = (await must(id, PROBE, signal)).trim();
    if (open) {
      await sandbox.destroy(id);
      throw new ToolError(
        'NETWORK_STILL_OPEN',
        `The sandbox could still reach ${open.replaceAll('\n', ', ')}, so it was removed`,
      );
    }
    return result;
  }
  const checkout = (id: string, repository: string, ref: string, context: AccessContext) =>
    signedIn(repository, context, (setup) =>
      must(
        id,
        setup +
          `export GIT_TERMINAL_PROMPT=0 && git init -q repo && cd repo && git remote add origin ${quote(repository)} && git fetch -q --depth 1 origin ${quote(ref)} && git checkout -q --detach FETCH_HEAD && git rev-parse HEAD`,
        context.signal,
        3 * QUICK_MS,
      ),
    );

  const open = defineTool({
    ...common,
    name: 'repository.open',
    version: '2',
    effect: 'reads',
    description: 'Copies a public repository into a new sandbox.',
    input: z.object({ repository: repositoryUrl, ref: z.string() }),
    output: z.object({
      sandboxId,
      commit: z.string(),
      files: z.array(z.string()),
      packageJson: z.string(),
    }),
    // Twice leaves a second sandbox, which holds a public copy and ends by itself.
    repeatable: true,
    timeoutMs: 5 * 60_000,
    maxOutputBytes: 1_000_000,
    maxPerMinute: 10,
    target: ({ repository }) => repository,
    async execute({ repository, ref }, context) {
      const { signal } = context;
      const id = await sandbox.create({ signal });
      try {
        const commit = (await checkout(id, repository, ref, context)).trim();
        const listed = await must(id, inRepo('git ls-files | head -n 2000'), signal);
        const manifest = await run(
          id,
          inRepo('head -c 20000 package.json 2>/dev/null || true'),
          signal,
        );
        return {
          sandboxId: id,
          commit,
          files: listed.split('\n').filter(Boolean),
          packageJson: manifest.output,
        };
      } catch (error) {
        await sandbox.destroy(id);
        throw error;
      }
    },
  });

  const compare = defineTool({
    ...common,
    name: 'repository.compare',
    version: '2',
    effect: 'reads',
    description: 'Shows what changed since another branch, tag or commit split off.',
    input: z.object({ sandboxId, repository: repositoryUrl, commit: z.string(), base: z.string() }),
    output: z.object({
      base: z.string(),
      patch: z.string(),
      added: z.record(z.string(), z.array(z.number())),
    }),
    repeatable: true,
    timeoutMs: 6 * 60_000,
    maxOutputBytes: 2_000_000,
    maxPerMinute: 10,
    target: (input) => input.base,
    async execute(input, context) {
      const { signal } = context;
      // The whole history, but only the files that differ. A change is judged from where it split off,
      // so that later work on the other branch does not look like part of it.
      const fetch = (ref: string) =>
        `git fetch -q --filter=blob:none --depth=2147483647 origin ${quote(ref)}`;
      return signedIn(input.repository, context, async (setup) => {
        const found = await must(
          input.sandboxId,
          setup +
            inRepo(
              `export GIT_TERMINAL_PROMPT=0 && ${fetch(input.commit)} && ${fetch(input.base)} && { git merge-base FETCH_HEAD HEAD || { echo 'The two have no history in common'; exit 1; }; }`,
            ),
          signal,
          COMMAND_MS,
        );
        const base = found.trim().split('\n').at(-1)!;
        // Git fetches the files that differ only now, so it needs the key again.
        const patch = await must(
          input.sandboxId,
          setup + inRepo(`git diff --no-ext-diff --no-textconv --no-color ${quote(base)} HEAD`),
          signal,
          COMMAND_MS,
        );
        if (patch.length > MAX_PATCH) {
          throw new ToolError('CHANGE_TOO_LARGE', 'The change is too large to review in one go');
        }
        return { base, patch: hideSecrets(patch), added: addedLines(patch) };
      });
    },
  });

  const locate = defineTool({
    ...common,
    name: 'repository.locate',
    effect: 'reads',
    description: 'Finds the lines on which quoted code stands.',
    input: z.object({
      sandboxId,
      quotes: z.array(z.object({ path, quote: z.string().max(5_000) })).max(50),
    }),
    output: z.object({ lines: z.array(z.number().nullable()) }),
    repeatable: true,
    timeoutMs: 3 * 60_000,
    maxOutputBytes: 10_000,
    maxPerMinute: 30,
    target: ({ quotes }) => `${quotes.length} passages`,
    async execute(input, { signal }) {
      const lines: (number | null)[] = [];
      for (const { path: file, quote: wanted } of input.quotes) {
        const { exitCode, output } = await run(
          input.sandboxId,
          inRepo(`head -c ${MAX_PATCH} -- ${quote(file)}`),
          signal,
        );
        // Compared as the model saw it, with secrets hidden.
        lines.push(exitCode === 0 ? lineOf(wanted, hideSecrets(output)) : null);
      }
      return { lines };
    },
  });

  const install = defineTool({
    ...common,
    name: 'repository.install',
    version: '2',
    effect: 'prepares',
    description: 'Installs dependencies, then cuts the sandbox off from the network.',
    input: z.object({ sandboxId, command }),
    output: commandResult,
    repeatable: true,
    timeoutMs: 6 * 60_000,
    maxOutputBytes: 100_000,
    maxPerMinute: 10,
    target: (input) => input.command || 'nothing to install',
    execute: (input, { signal }) => installAndCutOff(input.sandboxId, input.command, signal),
  });

  const isolate = defineTool({
    ...common,
    name: 'repository.isolate',
    version: '2',
    effect: 'reads',
    description: 'Cuts the sandbox off from the network, without running anything in it.',
    input: z.object({ sandboxId }),
    output: z.object({ isolated: z.boolean() }),
    repeatable: true,
    timeoutMs: 60_000,
    maxOutputBytes: 1_000,
    maxPerMinute: 10,
    target: () => 'the sandbox',
    async execute(input, { signal }) {
      await installAndCutOff(input.sandboxId, '', signal);
      return { isolated: true };
    },
  });

  const test = defineTool({
    ...common,
    name: 'repository.test',
    effect: 'prepares',
    description: 'Runs the tests of the repository.',
    input: z.object({ sandboxId, command }),
    output: commandResult,
    repeatable: true,
    timeoutMs: 6 * 60_000,
    maxOutputBytes: 100_000,
    maxPerMinute: 60,
    target: (input) => input.command,
    execute: (input, { signal }) => testCommand(input.sandboxId, input.command, signal),
  });

  const search = defineTool({
    ...common,
    name: 'repository.search',
    effect: 'reads',
    description:
      'Finds lines that match an extended regular expression in the files of the repository.',
    input: z.object({ sandboxId, pattern: z.string().min(1).max(300) }),
    output: z.object({ matches: z.string() }),
    repeatable: true,
    timeoutMs: 90_000,
    maxOutputBytes: 100_000,
    maxPerMinute: 300,
    target: ({ pattern }) => pattern,
    async execute(input, { signal }) {
      const { exitCode, output } = await run(
        input.sandboxId,
        // Untracked files are included, since the agent may have added some.
        inRepo(
          `git grep --untracked -nIE -e ${quote(input.pattern)} | cut -c1-300 | head -n 100; exit \${PIPESTATUS[0]}`,
        ),
        signal,
      );
      // 141: `head` had enough and closed the pipe.
      if (exitCode === 1) return { matches: 'No matches.' };
      if (exitCode !== 0 && exitCode !== 141)
        throw new ToolError('SEARCH_FAILED', output.slice(0, 400));
      return { matches: hideSecrets(output).slice(0, MAX_OUTPUT) };
    },
  });

  const read = defineTool({
    ...common,
    name: 'repository.read',
    effect: 'reads',
    description: 'Reads up to 400 lines of a file.',
    input: z.object({
      sandboxId,
      path,
      from: z.number().int().min(1).default(1).describe('First line'),
    }),
    output: z.object({ text: z.string() }),
    repeatable: true,
    timeoutMs: 90_000,
    maxOutputBytes: 100_000,
    maxPerMinute: 300,
    target: (input) => input.path,
    async execute(input, { signal }) {
      const lines = `sed -n '${input.from},${input.from + 399}p' -- ${quote(input.path)}`;
      const text = await must(input.sandboxId, inRepo(lines), signal);
      return { text: hideSecrets(text).slice(0, MAX_OUTPUT) };
    },
  });

  const edit = defineTool({
    ...common,
    name: 'repository.edit',
    effect: 'prepares',
    description:
      'Replaces one passage of a file. "find" must be copied exactly and occur once in the file.',
    input: z.object({
      sandboxId,
      path,
      find: z.string().min(1).max(20_000),
      replace: z.string().max(20_000),
    }),
    output: z.object({ edited: z.boolean() }),
    // A second try after a crash finds the passage gone and says so. It never edits twice.
    repeatable: true,
    timeoutMs: 90_000,
    maxOutputBytes: 1_000,
    maxPerMinute: 300,
    target: (input) => input.path,
    async execute(input, { signal }) {
      refuseHidden(input.find + input.replace);
      const file = quote(input.path);
      const size = Number(await must(input.sandboxId, inRepo(`wc -c < ${file}`), signal));
      if (size > MAX_FILE) throw new ToolError('FILE_TOO_LARGE', 'The file is too large to edit');
      const text = await must(input.sandboxId, inRepo(`cat -- ${file}`), signal);
      const parts = text.split(input.find);
      if (parts.length !== 2) {
        throw new ToolError(
          'PASSAGE_NOT_UNIQUE',
          `The passage occurs ${parts.length - 1} times in ${input.path}, not once`,
        );
      }
      await sandbox.write(input.sandboxId, `repo/${input.path}`, parts.join(input.replace), {
        signal,
      });
      return { edited: true };
    },
  });

  const write = defineTool({
    ...common,
    name: 'repository.write',
    effect: 'prepares',
    description: 'Creates a file, or replaces all of it. To change part of a file, use edit.',
    input: z.object({ sandboxId, path, content: z.string().max(MAX_FILE) }),
    output: z.object({ written: z.boolean() }),
    repeatable: true,
    timeoutMs: 90_000,
    maxOutputBytes: 1_000,
    maxPerMinute: 300,
    target: (input) => input.path,
    async execute(input, { signal }) {
      refuseHidden(input.content);
      await sandbox.write(input.sandboxId, `repo/${input.path}`, input.content, { signal });
      return { written: true };
    },
  });

  const diff = defineTool({
    ...common,
    name: 'repository.diff',
    effect: 'reads',
    description: 'Shows how the given files differ from the original.',
    input: z.object({ sandboxId, paths: z.array(path).max(200) }),
    output: z.object({ patch: z.string() }),
    repeatable: true,
    timeoutMs: 90_000,
    maxOutputBytes: 1_000_000,
    maxPerMinute: 60,
    target: ({ paths }) => `${paths.length} files`,
    async execute(input, { signal }) {
      if (input.paths.length === 0) return { patch: '' };
      const files = input.paths.map(quote).join(' ');
      const patch = await must(
        input.sandboxId,
        inRepo(
          `git add -f -N -- ${files} && git diff --no-ext-diff --no-textconv --no-color HEAD -- ${files}`,
        ),
        signal,
      );
      if (patch.length > MAX_PATCH)
        throw new ToolError('PATCH_TOO_LARGE', 'The patch is too large');
      return { patch };
    },
  });

  const verify = defineTool({
    ...common,
    name: 'repository.verify',
    version: '4',
    effect: 'prepares',
    description: 'Applies a patch to a fresh copy of the repository and runs its tests twice.',
    input: z.object({
      repository: repositoryUrl,
      commit: z.string(),
      install: command,
      test: command,
      patch: z.string().max(MAX_PATCH),
      testFiles: z.array(path),
    }),
    output: z.object({
      /** With only the changed tests applied. Absent if no test changed, or nothing else did. */
      testsOnly: commandResult.optional(),
      /** Of two runs, the one that failed. */
      result: commandResult,
    }),
    repeatable: true,
    timeoutMs: 25 * 60_000,
    maxOutputBytes: 200_000,
    maxPerMinute: 10,
    target: ({ repository }) => repository,
    async execute(input, context) {
      const { signal } = context;
      const id = await sandbox.create({ signal });
      try {
        await checkout(id, input.repository, input.commit, context);
        const installed = await installAndCutOff(id, input.install, signal);
        if (installed.exitCode !== 0) {
          throw new ToolError('INSTALL_FAILED', 'Dependencies did not install in a fresh copy');
        }
        await sandbox.write(id, 'change.patch', input.patch, { signal });
        const includes = input.testFiles.map((file) => `--include=${quote(escapeGlob(file))}`);
        let testsOnly;
        if (includes.length) {
          await must(id, inRepo(`git apply ${includes.join(' ')} ../change.patch`), signal);
          testsOnly = await testCommand(id, input.test, signal);
          // Back to the original, keeping what was installed.
          await must(id, inRepo(`git apply -R ${includes.join(' ')} ../change.patch`), signal);
        }
        await must(id, inRepo('git apply ../change.patch'), signal);
        // A patch can bring a test that passes only sometimes.
        const once = await testCommand(id, input.test, signal);
        const result = once.exitCode === 0 ? await testCommand(id, input.test, signal) : once;
        return { ...(testsOnly && { testsOnly }), result };
      } finally {
        await sandbox.destroy(id);
      }
    },
  });

  const close = defineTool({
    ...common,
    name: 'repository.close',
    effect: 'reads',
    description: 'Removes the sandbox.',
    input: z.object({ sandboxId }),
    output: z.object({ closed: z.boolean() }),
    repeatable: true,
    timeoutMs: 60_000,
    maxOutputBytes: 1_000,
    maxPerMinute: 60,
    target: () => 'the sandbox',
    async execute(input) {
      await sandbox.destroy(input.sandboxId);
      return { closed: true };
    },
  });

  return {
    open,
    compare,
    locate,
    install,
    isolate,
    test,
    search,
    read,
    edit,
    write,
    diff,
    verify,
    close,
  };
}

/** The real value would be lost if the placeholder were written back. */
function refuseHidden(text: string) {
  if (text.includes(HIDDEN)) {
    throw new ToolError(
      'SECRET_HIDDEN',
      'A secret was hidden from you here. Edit only the lines around it',
    );
  }
}

/** `git apply --include` takes patterns, and file names may hold their special characters. */
const escapeGlob = (file: string) => file.replace(/[*?[\]\\]/g, '\\$&');
