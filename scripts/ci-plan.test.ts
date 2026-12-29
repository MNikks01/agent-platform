import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { EVERYTHING, planChange, readGraph } from './ci-plan.ts';

const graph = readGraph();
/** The jobs that run, in one word each. */
const jobs = (...files: string[]) =>
  Object.entries(planChange(files, graph))
    .filter(([, runs]) => runs)
    .map(([job]) => job)
    .join(' ');
const ALL = Object.keys(EVERYTHING).join(' ');

it.each([
  ['documents', ['docs/roadmap.md', 'README.md', '.github/dependabot.yml'], ''],
  ['the web app', ['apps/web/src/components/ui.tsx'], 'browser'],
  ['a browser test', ['apps/web/e2e/app.spec.ts'], 'browser'],
  ['a unit test of the web app', ['apps/web/src/lib/format.test.ts'], ''],
  ['the API', ['apps/api/src/app.ts'], 'coverage browser server'],
  ['the worker', ['apps/worker/src/main.ts'], ALL],
  ['a test of the API', ['apps/api/tests/platform.test.ts'], 'coverage'],
  ['the databases of the tests', ['apps/api/tests/containers.ts'], 'coverage sandbox'],
  ['a test of the worker', ['apps/worker/tests/runtime.test.ts'], 'coverage sandbox'],
  ['an agent', ['packages/agents/src/devops/devops.ts'], ALL],
  ['an evaluation set', ['packages/agents/evals/shared/drive.ts'], 'coverage sandbox'],
  ['a migration', ['packages/database/migrations/0010_x.sql'], ALL],
  ['a package that everything uses', ['packages/contracts/src/roles.ts'], ALL],
  ['the server setup', ['deploy/compose.yml'], 'server'],
  ['the failure tests', ['load/failures.ts'], 'server'],
  ['the images', ['Dockerfile'], 'browser server'],
])('%s', (_, files, expected) => expect(jobs(...files)).toBe(expected));

it('adds up what several files need', () => {
  expect(jobs('docs/a.md', 'deploy/cron', 'apps/web/src/a.tsx')).toBe('browser server');
});

it.each([
  ['a dependency', 'pnpm-lock.yaml'],
  ['a manifest', 'apps/web/package.json'],
  ['the workflow', '.github/workflows/ci.yml'],
  ['these rules', 'scripts/ci-plan.ts'],
  ['a package that is gone', 'packages/removed/src/index.ts'],
  ['a file nobody thought of', 'something/new.txt'],
  ['a document inside a package', 'packages/agents/src/prompt.md'],
])('runs everything for %s, whatever else changed', (_, file) => {
  expect(jobs(file, 'docs/a.md')).toBe(ALL);
});

it('runs everything when it cannot tell what changed', () => {
  expect(planChange([], graph)).toEqual(EVERYTHING);
});

it('knows every file of the repository, apart from those that touch everything', () => {
  const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n');
  const outside = files.filter((file) => !/^(apps|packages)\//.test(file) && jobs(file) === ALL);
  // A new name here is safe but slow. Add it above if it can only touch some of the jobs.
  expect(outside.sort()).toEqual([
    '.editorconfig',
    '.env.example',
    '.env.production.example',
    '.github/workflows/ci.yml',
    '.github/workflows/release.yml',
    '.gitleaks.toml',
    '.nvmrc',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'scripts/ci-plan.test.ts',
    'scripts/ci-plan.ts',
    'tsconfig.json',
    'vitest.config.ts',
  ]);
});
