import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end journeys and role scenarios (CLAUDE.md A.3.7). The app must be
 * running with the demo seed and the local models:
 *   pnpm --filter @kit/eval seed:demo
 *   E2E_BASE_URL=http://localhost:3101 pnpm --filter web-e2e test
 * E2E_CHANNEL=msedge drives the installed Microsoft Edge instead of
 * Playwright's own Chromium. `--grep-invert @model` skips the journeys that
 * need the local language model (the role scenarios still run).
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // One retry, reported as "flaky" in the JSON results rather than hidden: a
  // rare production-only hydration error is still open (docs/AUDIT.md N12).
  retries: 1,
  workers: 1,
  reporter: [
    ['list'],
    ['json', { outputFile: '../../reports/e2e/results.json' }],
  ],
  globalTeardown: './tests/global-teardown.ts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3101',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}),
    // E2E_BROWSER_PATH runs another Chromium build (for example one already
    // installed by a newer Playwright) when the matching download is missing.
    ...(process.env.E2E_BROWSER_PATH
      ? { launchOptions: { executablePath: process.env.E2E_BROWSER_PATH } }
      : {}),
  },
  timeout: 60_000,
  expect: { timeout: 10_000 },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
