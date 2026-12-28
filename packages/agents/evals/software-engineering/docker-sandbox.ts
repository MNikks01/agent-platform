import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { SandboxAdapter } from '../../src/software-engineering/repository.ts';

/**
 * Stands in for the sandbox service in tests and evaluations. It runs only the small repositories
 * written in this folder. A container is not a safe place for other people's code.
 */
const IMAGE = 'node:26-bookworm';
const run = promisify(execFile);

export type SeedRepositories = Record<string, Record<string, string>>;

/** Downloads the image if it is missing. Call it first, so that no test's time limit pays for it. */
export const prepareDockerSandbox = () => run('docker', ['run', '--rm', IMAGE, 'true']);

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export function createDockerSandbox(
  repositories: SeedRepositories,
  /** For a repository, files that differ on its branch `change`. */
  changes: SeedRepositories = {},
  /** A Docker network to be on until it is cut off. Without one there is never any. */
  network = 'none',
) {
  const live = new Set<string>();
  const disconnected = new Set<string>();
  const send = (id: string, script: string, input: string) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn('docker', ['exec', '-i', id, 'bash', '-c', script]);
      let complaint = '';
      child.stderr.on('data', (chunk: Buffer) => (complaint += chunk.toString()));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(complaint))));
      child.stdin.end(input);
    });
  const put = (id: string, path: string, content: string) =>
    send(id, `mkdir -p "$(dirname ${quote(path)})" && cat > ${quote(path)}`, content);

  const adapter: SandboxAdapter = {
    async create() {
      const { stdout } = await run('docker', [
        ...['run', '--detach', '--rm', '--init', '--network', network, '--cap-drop', 'ALL'],
        ...['--memory', '1g', '--pids-limit', '512', '--user', 'node', '--workdir', '/home/node'],
        ...[IMAGE, 'sleep', '3600'],
      ]);
      const id = stdout.trim();
      live.add(id);
      for (const [name, files] of Object.entries(repositories)) {
        for (const [path, content] of Object.entries(files)) {
          await put(id, `seed/${name}/${path}`, content);
        }
      }
      // Fixed dates, so every copy has the same commit. Addresses of the code host lead here.
      await send(
        id,
        `git config --global user.name seed && git config --global user.email seed@example.com
         git config --global uploadpack.allowAnySHA1InWant true
         git config --global init.defaultBranch main
         git config --global url.file:///home/node/seed/.insteadOf https://github.com/
         export GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
         for repo in seed/*/*; do (cd "$repo" && git init -q && git add -A && git commit -qm seed); done`,
        '',
      );
      for (const [name, files] of Object.entries(changes)) {
        const inSeed = `cd ${quote(`seed/${name}`)} && export GIT_AUTHOR_DATE=2026-01-02T00:00:00Z GIT_COMMITTER_DATE=2026-01-02T00:00:00Z`;
        // The main branch moves on as well, which must not look like part of the change.
        await send(
          id,
          `${inSeed} && git branch change && echo later > later.txt && git add -A && git commit -qm later && git checkout -q change`,
          '',
        );
        for (const [path, content] of Object.entries(files)) {
          await put(id, `seed/${name}/${path}`, content);
        }
        await send(
          id,
          `${inSeed} && git add -A && git commit -qm change && git checkout -q main`,
          '',
        );
      }
      return id;
    },
    async disconnect(id) {
      if (network !== 'none' && !disconnected.has(id)) {
        await run('docker', ['network', 'disconnect', network, id]);
      }
      disconnected.add(id);
    },
    exec: async (id, script, { timeoutMs }) => {
      try {
        const { stdout } = await run('docker', ['exec', id, 'bash', '-c', script], {
          timeout: timeoutMs,
          maxBuffer: 10_000_000,
        });
        return { exitCode: 0, stdout };
      } catch (error) {
        const { code, stdout } = error as { code?: unknown; stdout?: string };
        if (typeof code !== 'number') throw error;
        return { exitCode: code, stdout: stdout ?? '' };
      }
    },
    write: (id, path, content) => put(id, path, content),
    async destroy(id) {
      if (!live.delete(id)) return;
      await run('docker', ['rm', '--force', id]);
    },
  };
  return { adapter, live, disconnected };
}
