import { ToolError } from '@platform/agent-runtime';
import type { RepositoryAccess } from '@platform/agents/shared';
import type { RepositoryChanges } from '@platform/agents/software-engineering';
import type { IntegrationCredential } from '@platform/contracts';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import type { Connection, Connections } from './connections.ts';
import { guardedRequest, readBody } from './guarded-request.ts';
import { isPublicAddress } from './networks.ts';

/**
 * A workspace's own GitHub App. Its private key stays here and signs a request for a key of an hour that
 * opens one repository, with no more rights than the task needs.
 */

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 1_000_000;

type App = Extract<IntegrationCredential, { type: 'github_app' }>;
interface Target {
  connection: Connection;
  isInternal: (address: string) => boolean;
  signal: AbortSignal;
}

function appOf({ credential }: Connection): App {
  if (credential.type === 'github_app') return credential;
  throw new ToolError('SIGN_IN_REJECTED', 'GitHub needs the sign-in details of an App');
}

/** Says who the App is, for some minutes. The clocks may differ by a minute. */
function identify({ appId, privateKey }: App): string {
  let key: KeyObject;
  try {
    key = createPrivateKey(privateKey);
  } catch {
    // Without the reason: it could quote the key.
    throw new ToolError('KEY_UNREADABLE', 'the private key of the GitHub App cannot be read');
  }
  const now = Math.floor(Date.now() / 1000);
  const text = [
    { alg: 'RS256', typ: 'JWT' },
    { iss: appId, iat: now - 60, exp: now + 8 * 60 },
  ]
    .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
    .join('.');
  return `${text}.${sign('RSA-SHA256', Buffer.from(text), key).toString('base64url')}`;
}

/** Failures never quote the answer or a key. The caller judges the status. */
async function ask(
  { connection, isInternal, signal }: Target,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  token: string,
  body?: unknown,
): Promise<{ status: number; answer: unknown }> {
  const url = new URL(`${connection.url}${path}`);
  const limit = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  try {
    const response = await guardedRequest(url, {
      method,
      signal: limit,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'agent-platform',
        'x-github-api-version': '2022-11-28',
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      isAllowed: (address) =>
        isInternal(address) || (url.protocol === 'https:' && isPublicAddress(address)),
    });
    const text = (await readBody(response, MAX_BYTES)).toString('utf8');
    return { status: response.statusCode ?? 0, answer: text && JSON.parse(text) };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ToolError && error.code === 'ADDRESS_REFUSED') throw error;
    throw new ToolError('SYSTEM_UNREACHABLE', 'GitHub could not be reached', { cause: error });
  }
}

function refused(status: number): ToolError {
  if (status === 401) {
    return new ToolError('SIGN_IN_REJECTED', 'GitHub rejected the App ID or its private key');
  }
  if (status === 404) {
    return new ToolError('NOT_INSTALLED', 'GitHub knows no such installation of this App');
  }
  return new ToolError('SYSTEM_FAILED', `GitHub answered with status ${status}`);
}

const installation = z.object({ suspended_at: z.string().nullish() });
const issued = z.object({
  token: z.string().min(1),
  repositories: z.array(z.object({ full_name: z.string() })),
});
const refusal = z.object({ message: z.string() });

/** Whether the key, the App and the installation belong together. */
export async function checkGithub(target: Target): Promise<void> {
  const app = appOf(target.connection);
  const path = `/app/installations/${app.installationId}`;
  const { status, answer } = await ask(target, 'GET', path, identify(app));
  if (status !== 200) throw refused(status);
  const found = installation.safeParse(answer);
  if (!found.success) throw new ToolError('ANSWER_UNKNOWN', 'GitHub answered in an unknown form');
  if (found.data.suspended_at) {
    throw new ToolError('SUSPENDED', 'the installation of the GitHub App is suspended');
  }
}

interface Options {
  /** Asked for every call, so a removed connection stops working at once. */
  connections: (context: { workspaceId: string; userId: string }) => Promise<Connections>;
  isInternal: (address: string) => boolean;
}
type Context = Parameters<RepositoryAccess['readKey']>[1];
type Permissions = Partial<Record<'contents' | 'pull_requests', 'read' | 'write'>>;

const nameOf = (repository: string) => new URL(repository).pathname.slice(1).replace(/\.git$/, '');

/** A key for one repository, or null if no App of the workspace covers it. */
async function issueKey(
  { connections, isInternal }: Options,
  repository: string,
  permissions: Permissions,
  context: Context,
) {
  const connection = (await connections(context)).github;
  if (!connection) return null;
  const target = { connection, isInternal, signal: context.signal };
  const app = appOf(connection);
  const fullName = nameOf(repository);
  const path = `/app/installations/${app.installationId}/access_tokens`;
  const { status, answer } = await ask(target, 'POST', path, identify(app), {
    repositories: [fullName.split('/')[1]],
    permissions,
  });
  if (status === 422) {
    const { data } = refusal.safeParse(answer);
    if (/permission/i.test(data?.message ?? '')) {
      const wanted = Object.entries(permissions).map(([name, right]) => `${name}: ${right}`);
      throw new ToolError(
        'NOT_PERMITTED',
        `the GitHub App lacks a permission. It needs ${wanted.join(' and ')}`,
      );
    }
    // Not one of its repositories. It may still be public.
    return null;
  }
  if (status !== 201) throw refused(status);
  const key = issued.safeParse(answer);
  if (!key.success) throw new ToolError('ANSWER_UNKNOWN', 'GitHub answered in an unknown form');
  const { token, repositories } = key.data;
  const revoke = async () => {
    // Also after the run was cancelled. If it fails, the key ends by itself within the hour.
    const own = { ...target, signal: AbortSignal.timeout(TIMEOUT_MS) };
    await ask(own, 'DELETE', '/installation/token', token).catch(() => undefined);
  };
  // GitHub was asked by name alone, and another owner can have a repository of the same name.
  if (repositories.some(({ full_name }) => full_name.toLowerCase() === fullName.toLowerCase())) {
    return { target, token, revoke };
  }
  await revoke();
  return null;
}

export const createRepositoryAccess = (options: Options): RepositoryAccess => ({
  readKey: (repository, context) => issueKey(options, repository, { contents: 'read' }, context),
});

const COMMIT = `mutation ($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}`;
const repositoryAnswer = z.object({ default_branch: z.string() });
const refAnswer = z.object({ object: z.object({ sha: z.string() }) });
const commitAnswer = z.object({ parents: z.array(z.object({ sha: z.string() })) });
const committed = z.object({
  data: z.object({
    createCommitOnBranch: z.object({ commit: z.object({ oid: z.string() }) }),
  }),
});
const pull = z.object({ html_url: z.string().startsWith('https://github.com/') });

/** Opens pull requests. The key that may write is used here, and goes nowhere else. */
export function createRepositoryChanges(options: Options): RepositoryChanges {
  async function withKey<T>(
    repository: string,
    context: Context,
    use: (request: <A>(call: Call<A>) => Promise<A | undefined>) => Promise<T>,
  ): Promise<T> {
    const permissions = { contents: 'write', pull_requests: 'write' } as const;
    const key = await issueKey(options, repository, permissions, context);
    if (!key) {
      throw new ToolError(
        'NOT_CONNECTED',
        'no GitHub App of this workspace covers this repository. Connect one under Settings',
      );
    }
    try {
      return await use(async ({ method = 'GET', path, body, answer: shape, unless }) => {
        const { status, answer } = await ask(key.target, method, path, key.token, body);
        if (status === unless) return undefined;
        if (status !== 200 && status !== 201) {
          throw new ToolError('SYSTEM_FAILED', `GitHub refused with status ${status}`);
        }
        const parsed = shape.safeParse(answer);
        if (parsed.success) return parsed.data;
        throw new ToolError('ANSWER_UNKNOWN', 'GitHub did not answer as expected');
      });
    } finally {
      await key.revoke();
    }
  }

  return {
    findBase: (repository, ref, context) =>
      withKey(repository, context, async (request) => {
        const path = `/repos/${nameOf(repository)}`;
        if (ref === 'HEAD') {
          return (await request({ path, answer: repositoryAnswer }))!.default_branch;
        }
        const branch = await request({
          path: `${path}/git/ref/heads/${ref}`,
          answer: refAnswer,
          unless: 404,
        });
        if (branch) return ref;
        throw new ToolError(
          'NOT_A_BRANCH',
          `"${ref}" is no branch, so a pull request cannot go there`,
        );
      }),

    openPullRequest: (
      { repository, commit, base, branch, title, body, written, deleted },
      context,
    ) =>
      withKey(repository, context, async (request) => {
        const name = nameOf(repository);
        const path = `/repos/${name}`;
        const head = encodeURIComponent(`${name.split('/')[0]}:${branch}`);
        const [there] = (await request({
          path: `${path}/pulls?state=all&per_page=1&head=${head}`,
          answer: z.array(pull),
        }))!;
        if (there) return { url: there.html_url };

        const created = await request({
          method: 'POST',
          path: `${path}/git/refs`,
          body: { ref: `refs/heads/${branch}`, sha: commit },
          answer: refAnswer,
          // It exists already, from a call that was interrupted.
          unless: 422,
        });
        try {
          const { object } =
            created ??
            (await request({ path: `${path}/git/ref/heads/${branch}`, answer: refAnswer }))!;
          if (object.sha === commit) {
            await request({
              method: 'POST',
              path: '/graphql',
              body: {
                query: COMMIT,
                variables: {
                  input: {
                    branch: { repositoryNameWithOwner: name, branchName: branch },
                    // GitHub refuses if anybody was faster.
                    expectedHeadOid: commit,
                    message: { headline: title },
                    fileChanges: {
                      additions: written,
                      deletions: deleted.map((file) => ({ path: file })),
                    },
                  },
                },
              },
              answer: committed,
            });
          } else {
            const { parents } = (await request({
              path: `${path}/git/commits/${object.sha}`,
              answer: commitAnswer,
            }))!;
            if (parents.length !== 1 || parents[0]!.sha !== commit) {
              throw new ToolError('BRANCH_TAKEN', 'somebody else has changed the new branch');
            }
          }
          const opened = (await request({
            method: 'POST',
            path: `${path}/pulls`,
            body: { title, body, base, head: branch },
            answer: pull,
          }))!;
          return { url: opened.html_url };
        } catch (error) {
          if (!(error instanceof ToolError)) throw error;
          // Not removed here: nobody knows for certain how far it came.
          throw new ToolError(
            error.code,
            `${error.message}. Look on GitHub for the branch "${branch}", which may be left over`,
            { cause: error },
          );
        }
      }),
  };
}

interface Call<A> {
  method?: 'GET' | 'POST';
  path: string;
  body?: unknown;
  answer: z.ZodType<A>;
  /** With this status the answer is undefined. Every other failure is an error. */
  unless?: number;
}
