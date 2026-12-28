import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';

/**
 * Decides which of the slow CI jobs a change needs. The fast ones (format, lint, types, unit tests,
 * secrets, static analysis, advisories) always run and are not decided here.
 *
 * A file this does not know makes everything run. So do pull requests into main, main itself, the
 * weekly run and a run started by hand.
 */
export interface Plan {
  /** Unit and integration tests against real databases, with coverage limits. */
  coverage: boolean;
  /** Agent tests against real Prometheus, Loki, Kubernetes, Terraform and git in containers. */
  sandbox: boolean;
  /** Browser and accessibility tests against the production images. */
  browser: boolean;
  /** Lost workers and databases, the rehearsal of a server, and the image scan. */
  server: boolean;
}
/** Each package of the workspace, with the packages of the workspace it uses. */
export type Graph = Record<string, string[]>;

export const EVERYTHING: Plan = { coverage: true, sandbox: true, browser: true, server: true };
const NOTHING: Plan = { coverage: false, sandbox: false, browser: false, server: false };

/** Covered completely by the jobs that always run. */
const FAST_ONLY =
  /^(docs\/|\.github\/ISSUE_TEMPLATE\/|\.githooks\/|[^/]+\.md$|\.github\/(dependabot\.yml|pull_request_template\.md)$|scripts\/check-[\w-]+\.sh$|eslint\.config\.js$|\.prettier(rc|ignore)|\.gitignore$)/;
/** Left out of the images, or without effect in them. */
const TEST = /\/(tests|evals)\/|\.test\.tsx?$/;

function dependents(name: string, graph: Graph): Set<string> {
  const found = new Set([name]);
  // A set visits what is added while it is walked.
  for (const current of found) {
    for (const [other, uses] of Object.entries(graph)) if (uses.includes(current)) found.add(other);
  }
  return found;
}

function planFor(file: string, graph: Graph): Plan {
  if (FAST_ONLY.test(file)) return NOTHING;
  if (/^(deploy|load)\//.test(file)) return { ...NOTHING, server: true };
  if (/^(Dockerfile|\.dockerignore|docker-compose\.yml)$/.test(file)) {
    return { ...NOTHING, browser: true, server: true };
  }
  if (file.startsWith('apps/web/e2e/')) return { ...NOTHING, browser: true };
  const folder = /^(?:apps|packages)\/[^/]+(?=\/)/.exec(file)?.[0];
  if (!folder || !graph[folder] || /\/package\.json$/.test(file)) return EVERYTHING;

  const affected = dependents(folder, graph);
  const isServerSide = [...affected].some((name) => name !== 'apps/web');
  const runs = !TEST.test(file);
  return {
    coverage: isServerSide,
    // The databases of these tests are started by a file of the API's tests.
    sandbox: affected.has('apps/worker') || file === 'apps/api/tests/containers.ts',
    browser: runs,
    server: runs && isServerSide,
  };
}

export function planChange(files: string[], graph: Graph): Plan {
  // Nothing changed means that the comparison went wrong.
  if (files.length === 0) return EVERYTHING;
  const plans = files.map((file) => planFor(file, graph));
  const any = (job: keyof Plan) => plans.some((plan) => plan[job]);
  return {
    coverage: any('coverage'),
    sandbox: any('sandbox'),
    browser: any('browser'),
    server: any('server'),
  };
}

export function readGraph(): Graph {
  const folders = ['apps', 'packages'].flatMap((parent) =>
    readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => `${parent}/${name}`),
  );
  const packages = folders.map((folder) => ({
    folder,
    ...(JSON.parse(readFileSync(`${folder}/package.json`, 'utf8')) as {
      name: string;
      dependencies?: object;
      devDependencies?: object;
    }),
  }));
  return Object.fromEntries(
    packages.map(({ folder, dependencies, devDependencies }) => {
      const uses = Object.keys({ ...dependencies, ...devDependencies });
      return [folder, packages.filter(({ name }) => uses.includes(name)).map((p) => p.folder)];
    }),
  );
}

const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { encoding: 'utf8' }).trim();

/**
 * True for a merge that left the files exactly as the pull request had them, if CI passed for that
 * pull request. Testing the same files again would say nothing new.
 */
function isAlreadyTested(repository: string): boolean {
  const [, , head, ...more] = run('git', 'rev-list', '--parents', '-1', 'HEAD').split(' ');
  if (!head || more.length) return false;
  if (run('git', 'rev-parse', 'HEAD^{tree}') !== run('git', 'rev-parse', `${head}^{tree}`)) {
    return false;
  }
  const runs = `repos/${repository}/actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=${head}`;
  return Number(run('gh', 'api', runs, '--jq', '.total_count')) > 0;
}

function decide(): [Plan, reason: string] {
  const { EVENT, BASE, BASE_SHA, HEAD_SHA, REF, GITHUB_REPOSITORY } = process.env;
  if (EVENT === 'pull_request' && BASE !== 'main') {
    // -z and no renames: every name as it is, and a moved file counts in both places.
    const range = `${BASE_SHA!}...${HEAD_SHA!}`;
    const files = run('git', 'diff', '-z', '--no-renames', '--name-only', range).split('\0');
    const changed = files.filter(Boolean);
    return [planChange(changed, readGraph()), `${changed.length} changed files`];
  }
  if (EVENT === 'push' && REF === 'refs/heads/development' && isAlreadyTested(GITHUB_REPOSITORY!)) {
    return [NOTHING, 'the same files passed in their pull request'];
  }
  return [EVERYTHING, 'this kind of run always checks everything'];
}

if (import.meta.main) {
  const [plan, reason] = decide();
  const suites = (['coverage', 'sandbox'] as const).filter((suite) => plan[suite]);
  const { browser, server } = plan;
  appendFileSync(
    process.env.GITHUB_OUTPUT!,
    `suites=${JSON.stringify(suites)}\nbrowser=${browser}\nserver=${server}\n`,
  );
  const rows = Object.entries(plan).map(
    ([job, runs]) => `| ${job} | ${runs ? 'runs' : 'skipped'} |`,
  );
  const summary = `Decided by ${reason}.\n\n| Job | |\n| --- | --- |\n${rows.join('\n')}\n`;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY!, summary);
  process.stdout.write(summary);
}
