import { ToolError } from '@platform/agent-runtime';
import type { SandboxAdapter } from '@platform/agents/software-engineering';
import {
  AuthenticationError,
  CommandExitError,
  RateLimitError,
  Sandbox,
  SandboxNotFoundError,
} from 'e2b';

/** Longer than a run may work, and within the free plan's hour. */
const LIFETIME_MS = 58 * 60_000;
/** The code host and the package registries, while dependencies are installed. */
const INSTALL_HOSTS = [
  'github.com',
  'codeload.github.com',
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
];

/** The only file that knows the vendor. Not yet run against the real service. */
export function createE2bSandbox(apiKey: string): SandboxAdapter {
  const connect = (id: string, signal: AbortSignal) => Sandbox.connect(id, { apiKey, signal });
  return {
    async create({ signal }) {
      const sandbox = await Sandbox.create({
        apiKey,
        signal,
        timeoutMs: LIFETIME_MS,
        lifecycle: { onTimeout: 'kill' },
        network: {
          allowOut: INSTALL_HOSTS,
          denyOut: ['0.0.0.0/0'],
          // Nobody outside may reach a server that the repository starts.
          allowPublicTraffic: false,
        },
      }).catch(explain);
      return sandbox.sandboxId;
    },
    async disconnect(id, { signal }) {
      await Sandbox.updateNetwork(id, { allowInternetAccess: false }, { apiKey, signal }).catch(
        explain,
      );
    },
    async exec(id, script, { signal, timeoutMs }) {
      const sandbox = await connect(id, signal).catch(explain);
      try {
        const { exitCode, stdout } = await sandbox.commands.run(script, {
          timeoutMs,
          signal,
        });
        return { exitCode, stdout };
      } catch (error) {
        if (error instanceof CommandExitError) {
          return { exitCode: error.exitCode, stdout: error.stdout as string };
        }
        return explain(error);
      }
    },
    async write(id, path, content, { signal }) {
      const sandbox = await connect(id, signal).catch(explain);
      await sandbox.files.write(path, content, { signal }).catch(explain);
    },
    async destroy(id) {
      await Sandbox.kill(id, { apiKey }).catch(explain);
    },
  };
}

function explain(cause: unknown): never {
  if (cause instanceof AuthenticationError) {
    throw new ToolError('SANDBOX_KEY_REJECTED', 'The sandbox service rejected its API key', {
      cause,
    });
  }
  if (cause instanceof RateLimitError) {
    throw new ToolError('SANDBOX_LIMIT', 'The sandbox plan has no room for this now', { cause });
  }
  if (cause instanceof SandboxNotFoundError) {
    throw new ToolError('SANDBOX_GONE', 'The sandbox has ended', { cause });
  }
  throw cause;
}
