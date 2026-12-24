import { defineConfig } from '@playwright/test';

/**
 * Recording runs (not part of the test suite): drive the running app at
 * 1920x1080 with video capture, as the demo recording will. The app must
 * already be running with the demo seed (pnpm --filter @kit/eval seed:demo).
 *   RECORD_BASE_URL=http://localhost:3100 pnpm --filter web-e2e exec playwright test -c recording
 * RECORD_CHANNEL=msedge drives the installed Microsoft Edge instead of
 * Playwright's own Chromium (useful when the browser download is unavailable).
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.record.ts',
  outputDir: '../test-results/recording',
  reporter: 'list',
  workers: 1,
  retries: 0,
  timeout: 5 * 60 * 1000,
  use: {
    baseURL: process.env.RECORD_BASE_URL ?? 'http://localhost:3100',
    viewport: { width: 1920, height: 1080 },
    ...(process.env.RECORD_CHANNEL
      ? { channel: process.env.RECORD_CHANNEL }
      : {}),
    // E2E_BROWSER_PATH: another Chromium build, as in ../playwright.config.ts.
    ...(process.env.E2E_BROWSER_PATH
      ? { launchOptions: { executablePath: process.env.E2E_BROWSER_PATH } }
      : {}),
    video: { mode: 'on', size: { width: 1920, height: 1080 } },
  },
});
