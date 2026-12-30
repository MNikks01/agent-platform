import { defineTool, ToolError } from '@platform/agent-runtime';
import type { EngineeringReport } from '@platform/contracts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { notConfigured } from '../shared/not-configured.ts';
import {
  createSandboxShell,
  gitRef,
  repositoryUrl,
  type repositoryTools,
  type SandboxAdapter,
} from '../shared/repository.ts';
import { hideSecrets } from '../shared/secrets.ts';

/**
 * The only change this agent can make outside its sandbox: a new branch with one commit, and a pull
 * request for it. A person asks for it at the start and approves the exact patch at the end. The key
 * that may write stays on the server, and never comes near the sandbox.
 */

interface ChangeContext {
  workspaceId: string;
  userId: string;
  signal: AbortSignal;
}
export interface RepositoryChanges {
  /**
   * The branch a pull request would go to: `ref`, or the default branch for `HEAD`. Throws a ToolError
   * if it is no branch, or if the workspace's connection may not open pull requests there.
   */
  findBase: (repository: string, ref: string, context: ChangeContext) => Promise<string>;
  /** Doing it again with the same branch name finds what is there, and opens no second one. */
  openPullRequest: (change: ProposedChange, context: ChangeContext) => Promise<{ url: string }>;
}
export interface ProposedChange {
  repository: string;
  /** The commit the patch was made for. The new branch starts there. */
  commit: string;
  base: string;
  branch: string;
  title: string;
  body: string;
  /** Whole files, in base64. */
  written: { path: string; contents: string }[];
  deleted: string[];
}

const missing = notConfigured('No adapter for pull requests is set up here');
export const noChanges: RepositoryChanges = { findBase: missing, openPullRequest: missing };

const WORKFLOWS = '.github/workflows/';
const PLAIN_FILE = '100644';
const NO_FILE = '000000';
const MAX_BLOB = 2_000_000;

/** Why a patch cannot become a pull request here. Asked before a person is. */
export function unfitForPullRequest(patch: string): string | undefined {
  if (
    /^(?:old|new) mode |^(?:new|deleted) file mode (?!100644$)|^index \S+ (?!100644$)/m.test(patch)
  ) {
    return 'It touches a link or a file that can be run';
  }
  if (/^(?:Binary files |GIT binary patch)/m.test(patch)) return 'It changes a binary file';
  if (/^diff --git "?a\/\.github\/workflows\//m.test(patch)) return 'It changes a CI workflow';
  return undefined;
}

/** Reads what the patch makes of a fresh copy. Nothing of the repository is run. */
async function filesAfter(
  sandbox: SandboxAdapter,
  { open, isolate }: Pick<ReturnType<typeof repositoryTools>, 'open' | 'isolate'>,
  { repository, commit, patch }: { repository: string; commit: string; patch: string },
  context: Parameters<typeof open.execute>[1],
) {
  const { must, run, inRepo } = createSandboxShell(sandbox);
  const { signal } = context;
  const { sandboxId: id } = await open.execute({ repository, ref: commit }, context);
  try {
    await isolate.execute({ sandboxId: id }, context);
    await sandbox.write(id, 'change.patch', patch, { signal });
    const listed = await must(
      id,
      inRepo(
        'git apply --index ../change.patch && git -c core.quotePath=false diff --cached --raw --no-renames --no-abbrev HEAD',
      ),
      signal,
    );
    const written: ProposedChange['written'] = [];
    const deleted: string[] = [];
    for (const line of listed.split('\n').filter(Boolean)) {
      const [, before, after, blob, path] =
        /^:(\d{6}) (\d{6}) \w+ (\w+) [AMD]\t([^"].*)$/.exec(line) ?? [];
      const isPlain = [before, after].every((mode) => mode === PLAIN_FILE || mode === NO_FILE);
      if (!isPlain || !path || path.startsWith(WORKFLOWS)) {
        throw new ToolError('CHANGE_NOT_ALLOWED', 'the patch changes more than ordinary files');
      }
      if (after === NO_FILE) {
        deleted.push(path);
        continue;
      }
      const read = await run(id, inRepo(`git cat-file blob ${blob!} | base64 -w0`), signal, {
        maxBytes: MAX_BLOB,
      });
      const contents = Buffer.from(read.output, 'base64');
      // Git names a file by its content, so a file that was cut off does not match its name.
      const name = createHash('sha1').update(`blob ${contents.length}\0`).update(contents);
      if (name.digest('hex') !== blob) {
        throw new ToolError('FILE_TOO_LARGE', 'a changed file is too large for a pull request');
      }
      written.push({ path, contents: contents.toString('base64') });
    }
    return { written, deleted };
  } finally {
    await sandbox.destroy(id);
  }
}

export function pullRequestTools(
  sandbox: SandboxAdapter,
  tools: Pick<ReturnType<typeof repositoryTools>, 'open' | 'isolate'>,
  changes: RepositoryChanges,
) {
  const common = { version: '1', permission: 'execution:run', repeatable: true } as const;

  const findBase = defineTool({
    ...common,
    name: 'repository.base',
    description: 'Finds the branch for a pull request, and whether one may be opened there.',
    risk: 'low',
    effect: 'reads',
    input: z.object({ repository: repositoryUrl, ref: gitRef }),
    output: z.object({ base: gitRef }),
    timeoutMs: 90_000,
    maxOutputBytes: 1_000,
    maxPerMinute: 10,
    target: ({ repository }) => repository,
    async execute({ repository, ref }, context) {
      return { base: await changes.findBase(repository, ref, context) };
    },
  });

  const propose = defineTool({
    ...common,
    name: 'repository.propose',
    description: 'Puts a patch on a new branch and opens a pull request for it. Merges nothing.',
    risk: 'high',
    effect: 'changes',
    input: z.object({
      repository: repositoryUrl,
      commit: z.string().regex(/^[0-9a-f]{40}$/),
      base: gitRef,
      title: z.string().min(1).max(100),
      body: z.string().max(30_000),
      patch: z.string().min(1),
    }),
    output: z.object({ url: z.string() }),
    timeoutMs: 8 * 60_000,
    maxOutputBytes: 1_000,
    maxPerMinute: 5,
    target: ({ repository, base }) => `${repository}, into ${base}`,
    async execute({ patch, ...change }, context) {
      const files = await filesAfter(sandbox, tools, { ...change, patch }, context);
      // The same call finds its own branch again after a crash.
      const id = createHash('sha256').update(context.idempotencyKey).digest('hex').slice(0, 12);
      return changes.openPullRequest(
        { ...change, ...files, branch: `agent-platform/${id}` },
        context,
      );
    },
  });
  return { findBase, propose };
}

/** On GitHub "#7" can close an issue and "@name" calls a person. A report must do neither. */
const defuse = (text: string) =>
  hideSecrets(text)
    .replace(/#(?=\d)/g, '# ')
    .replace(/\b(issues|pull|GH)([/-])(?=\d)/gi, '$1$2 ');
const wrap = (text: string) => text.replace(/(.{1,96})(?:[^\S\n]+|$)/gm, '$1\n').trimEnd();

/** What stands in the pull request. The words of the model are in a block that GitHub leaves alone. */
export function describePullRequest(
  report: Pick<EngineeringReport, 'summary' | 'warnings' | 'concerns' | 'reproduced'>,
  task: string,
): { title: string; body: string } {
  const list = (title: string, items: string[]) =>
    items.length ? [`${title}\n${items.map((item) => `- ${item}`).join('\n')}`] : [];
  const words = wrap(
    defuse(
      [
        report.summary,
        ...list('Look at this first:', report.warnings ?? []),
        ...list('Worth checking:', report.concerns),
      ].join('\n\n'),
    ),
  ).slice(0, 25_000);
  const longest = Math.max(2, ...[...words.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = '`'.repeat(longest + 1);
  const firstLine = defuse(task).replaceAll('@', '').trim().split('\n')[0]!.trim();
  return {
    title: firstLine.length > 72 ? `${firstLine.slice(0, 71).trimEnd()}…` : firstLine,
    body: [
      'Written by an AI agent, and approved for opening by a person. Review it like any other change.',
      `The tests pass in a fresh copy. ${
        report.reproduced
          ? 'Its own tests fail without the change.'
          : 'No test fails without the change, so the tests do not prove what it does.'
      }`,
      `${fence}text\n${words}\n${fence}`,
    ].join('\n\n'),
  };
}
