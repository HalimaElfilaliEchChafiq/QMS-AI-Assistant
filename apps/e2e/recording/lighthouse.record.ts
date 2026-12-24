import { chromium, expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { signIn } from './sign-in';

/**
 * Lighthouse scores (CLAUDE.md C.2.10) of the key screens on the running
 * production build with the demo seed, signed in as the demo admin. Lighthouse
 * attaches to the signed-in browser over the DevTools port and keeps its
 * cookies (--disable-storage-reset). Desktop preset: the app is a desktop tool.
 * Writes reports/perf/lighthouse.json.
 *   RECORD_BASE_URL=http://localhost:3101 pnpm --filter web-e2e exec playwright test -c recording lighthouse
 */
const LIGHTHOUSE = 'lighthouse@13.9.1';
const DEBUG_PORT = 9223;
const CATEGORIES = ['performance', 'accessibility', 'best-practices'] as const;
const REPORT = resolve(__dirname, '../../../reports/perf/lighthouse.json');
/** Asynchronous: a blocking call stops Playwright reading the browser pipe, and the browser stalls. */
const run = promisify(execFile);
/** npx without a shell: on Windows npx is a .cmd file, so run its script with node. */
const NPX: [string, string[]] =
  process.platform === 'win32'
    ? [
        process.execPath,
        [join(dirname(process.execPath), 'node_modules/npm/bin/npx-cli.js')],
      ]
    : ['npx', []];

const SCREENS = [
  ['Sign in', '/auth/sign-in'],
  ['Quality cockpit', '/home'],
  ['Chat', '/home/chat'],
  ['PFMEA list', '/home/pfmea'],
  ['Audit planner', '/home/audit'],
  ['Document check', '/home/verify'],
  ['8D reports', '/home/8d'],
  ['Documents (admin)', '/home/admin/documents'],
] as const;

interface LighthouseResult {
  categories: Record<string, { score: number | null }>;
  audits: Record<string, { numericValue?: number }>;
  finalDisplayedUrl: string;
}

test('lighthouse scores of the key screens', async ({ baseURL }) => {
  test.setTimeout(20 * 60 * 1000);
  const profile = mkdtempSync(join(tmpdir(), 'qp-lighthouse-'));
  const context = await chromium.launchPersistentContext(profile, {
    viewport: { width: 1920, height: 1080 },
    args: [`--remote-debugging-port=${DEBUG_PORT}`],
    ...(process.env.E2E_BROWSER_PATH
      ? { executablePath: process.env.E2E_BROWSER_PATH }
      : {}),
  });
  const rows = [];
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultNavigationTimeout(60_000);
    await page.goto(baseURL!);
    // The sign-in page is measured before signing in, the rest after.
    for (const [name, path] of SCREENS) {
      if (path === '/home') await signIn(page);
      const out = join(profile, 'report.json');
      await run(
        NPX[0],
        [
          ...NPX[1],
          '-y',
          LIGHTHOUSE,
          new URL(path, baseURL).toString(),
          `--port=${DEBUG_PORT}`,
          '--preset=desktop',
          `--only-categories=${CATEGORIES.join(',')}`,
          '--disable-storage-reset',
          '--output=json',
          `--output-path=${out}`,
          '--quiet',
        ],
        { maxBuffer: 64 * 1024 * 1024 },
      );
      const result = JSON.parse(readFileSync(out, 'utf8')) as LighthouseResult;
      // A lost session would measure the sign-in redirect instead.
      expect(new URL(result.finalDisplayedUrl).pathname).toBe(path);
      const score = (key: string) =>
        Math.round((result.categories[key]?.score ?? 0) * 100);
      rows.push({
        name,
        path,
        finalPath: new URL(result.finalDisplayedUrl).pathname,
        performance: score('performance'),
        accessibility: score('accessibility'),
        bestPractices: score('best-practices'),
        cls: result.audits['cumulative-layout-shift']?.numericValue ?? null,
        lcpMs: result.audits['largest-contentful-paint']?.numericValue ?? null,
      });
    }
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
  writeFileSync(
    REPORT,
    `${JSON.stringify(
      {
        commit: (
          await run('git', ['rev-parse', '--short', 'HEAD'])
        ).stdout.trim(),
        dirty:
          (
            await run('git', ['status', '--porcelain', '--untracked-files=no'])
          ).stdout.trim() !== '',
        tool: LIGHTHOUSE,
        preset: 'desktop',
        baseURL,
        measuredAt: new Date().toISOString(),
        screens: rows,
      },
      null,
      2,
    )}\n`,
  );
});
