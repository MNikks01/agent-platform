import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['apps/*/tests/**/*.test.ts'],
          exclude: ['apps/worker/tests/engineering.test.ts'],
          globalSetup: ['apps/api/tests/containers.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        // On its own, because its containers would starve the tests above that depend on timing.
        test: {
          name: 'sandbox',
          include: ['apps/worker/tests/engineering.test.ts'],
          globalSetup: ['apps/api/tests/containers.ts'],
          testTimeout: 120_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
