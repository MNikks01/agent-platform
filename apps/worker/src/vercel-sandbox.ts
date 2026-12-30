import { ToolError } from '@platform/agent-runtime';
import type { SandboxAdapter } from '@platform/agents/shared';
import { APIError, Sandbox, StreamError } from '@vercel/sandbox';
import { INSTALL_HOSTS } from './install-hosts.ts';

/** The longest that the free plan allows. */
const LIFETIME_MS = 45 * 60_000;

export interface VercelAccess {
  token: string;
  teamId: string;
  projectId: string;
  /** For tests. */
  fetch?: typeof fetch;
}

/** The only file that knows this vendor. Not yet run against the real service. */
export function createVercelSandbox(access: VercelAccess): SandboxAdapter {
  const find = (id: string, signal?: AbortSignal) =>
    Sandbox.get({ ...access, name: id, resume: false, ...(signal && { signal }) });
  // Everything goes to the session itself. The methods of the sandbox would start a sandbox that has
  // ended again, empty.
  const session = async (id: string, signal: AbortSignal) =>
    (await find(id, signal)).currentSession();

  const exec: SandboxAdapter['exec'] = async (id, script, { signal, timeoutMs }) => {
    try {
      const running = await session(id, signal);
      const done = await running.runCommand({
        cmd: 'bash',
        args: ['-c', `cd ~ || exit 1\n${script}`],
        timeoutMs,
        signal,
      });
      return { exitCode: done.exitCode, stdout: await done.stdout({ signal }) };
    } catch (error) {
      return explain(error);
    }
  };

  return {
    async create({ signal }) {
      const sandbox = await Sandbox.create({
        ...access,
        signal,
        timeout: LIFETIME_MS,
        // Without this its disk would be kept when it ends.
        persistent: false,
        networkPolicy: { allow: INSTALL_HOSTS },
      }).catch((error: unknown) => {
        if (status(error) === 404) throw refused(error);
        return explain(error);
      });
      return sandbox.name;
    },
    async disconnect(id, { signal }) {
      try {
        await (await session(id, signal)).update({ networkPolicy: 'deny-all' }, { signal });
      } catch (error) {
        explain(error);
      }
    },
    exec,
    async write(id, path, content, { signal }) {
      const home = (await exec(id, 'pwd', { signal, timeoutMs: 30_000 })).stdout.trim();
      try {
        const running = await session(id, signal);
        await running.writeFiles([{ path: `${home}/${path}`, content }], { signal });
      } catch (error) {
        explain(error);
      }
    },
    async destroy(id) {
      try {
        await (await find(id)).delete();
      } catch (error) {
        if (status(error) !== 404) explain(error);
      }
    },
  };
}

const status = (error: unknown) => (error instanceof APIError ? error.response.status : undefined);

const refused = (cause: unknown) =>
  new ToolError('SANDBOX_KEY_REJECTED', 'The sandbox service rejected its token, team or project', {
    cause,
  });

function explain(cause: unknown): never {
  const code = status(cause);
  if (code === 401 || code === 403) throw refused(cause);
  // 402: what the free plan includes is used up.
  if (code === 402 || code === 429) {
    throw new ToolError('SANDBOX_LIMIT', 'The sandbox plan has no room for this now', { cause });
  }
  // The stream breaks when a sandbox ends in the middle of a command. 422: it is just ending.
  if (code === 404 || code === 410 || code === 422 || cause instanceof StreamError) {
    throw new ToolError('SANDBOX_GONE', 'The sandbox has ended', { cause });
  }
  throw cause;
}
