import { defineConfig, devices } from '@playwright/test';

/** Runs against `docker compose --profile app up --wait`: the production images, no stand-ins. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: 'http://localhost:3100', trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', testMatch: 'app.spec.ts', use: devices['Desktop Chrome'] },
    { name: 'phone', testMatch: 'app.spec.ts', use: devices['Pixel 7'] },
    // Restarts the API, so it waits until the others are done.
    { name: 'reconnect', testMatch: 'reconnect.spec.ts', dependencies: ['desktop', 'phone'] },
  ],
});
