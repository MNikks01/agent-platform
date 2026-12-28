import { defineConfig } from 'vitest/config';

const CONTAINER_TESTS = [
  'apps/worker/tests/architecture.test.ts',
  'apps/worker/tests/engineering.test.ts',
  'apps/worker/tests/devops.test.ts',
  'apps/worker/tests/incident.test.ts',
  'apps/worker/tests/security.test.ts',
  'apps/worker/tests/sandbox.test.ts',
  'apps/worker/tests/audit.test.ts',
];

export default defineConfig({
  test: {
    coverage: {
      include: ['apps/{api,worker}/src/**', 'packages/*/src/**'],
      exclude: ['**/*.test.ts'],
      reporter: ['text-summary', 'html'],
      // A little under what is measured. Raise them when coverage rises; do not lower them.
      thresholds: { statements: 78, branches: 69, functions: 78, lines: 79 },
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: [
            'apps/*/{src,evals}/**/*.test.ts',
            'packages/*/{src,evals}/**/*.test.ts',
            'scripts/*.test.ts',
          ],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['apps/*/tests/**/*.test.ts'],
          exclude: CONTAINER_TESTS,
          globalSetup: ['apps/api/tests/containers.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        // On its own, because its containers would starve the tests above that depend on timing.
        test: {
          name: 'sandbox',
          include: CONTAINER_TESTS,
          globalSetup: ['apps/api/tests/containers.ts'],
          testTimeout: 120_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
