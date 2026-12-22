import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { signIn } from './sign-in';

/**
 * Accessibility scan (WCAG 2.2 A and AA rules of axe-core) of every key screen,
 * on the running app with the demo seed. Writes reports/a11y.md and fails on
 * any violation.
 *   RECORD_BASE_URL=http://localhost:3101 pnpm --filter web-e2e exec playwright test -c recording a11y
 */
const REPORT = resolve(__dirname, '../../../reports/a11y.md');
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface ScreenResult {
  name: string;
  path: string;
  violations: {
    id: string;
    impact: string;
    nodes: number;
    help: string;
    targets: string[];
  }[];
}

async function scan(page: Page, name: string): Promise<ScreenResult> {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.animate-pulse')).toHaveCount(0, {
    timeout: 30_000,
  });
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return {
    name,
    path: new URL(page.url()).pathname,
    violations: result.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? 'unknown',
      nodes: v.nodes.length,
      help: v.help,
      targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
    })),
  };
}

test('axe scan of key screens', async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const results: ScreenResult[] = [];

  await page.goto('/auth/sign-in');
  results.push(await scan(page, 'Sign in'));

  await signIn(page);
  for (const [path, name] of [
    ['/home', 'Cockpit'],
    ['/home/chat', 'Ask the QMS'],
    ['/home/pfmea', 'PFMEA list'],
    ['/home/verify', 'Document check'],
    ['/home/8d', '8D list'],
    ['/home/audit', 'Audit programme'],
    ['/home/admin/documents', 'Documents'],
    ['/home/admin/users', 'Users'],
    ['/home/admin/audit', 'Audit trail'],
    ['/home/admin/insights', 'Insights'],
    ['/home/admin/sharepoint', 'SharePoint'],
    ['/home/admin/settings', 'Model settings'],
  ] as const) {
    await page.goto(path);
    results.push(await scan(page, name));
  }

  await page.goto('/home/pfmea');
  await page.getByRole('link', { name: 'HSG-100 housing line' }).click();
  await page.waitForURL('**/home/pfmea/**');
  results.push(await scan(page, 'PFMEA grid'));

  await page.goto('/home/8d');
  await page.getByRole('link', { name: '8D-2026-017' }).click();
  await page.waitForURL('**/home/8d/**');
  await page.getByRole('button', { name: /Root cause/ }).click();
  results.push(await scan(page, '8D root cause and Ishikawa'));

  const total = results.reduce(
    (sum, r) => sum + r.violations.reduce((n, v) => n + v.nodes, 0),
    0,
  );
  const lines = [
    '# Accessibility scan',
    '',
    `axe-core rules tagged ${WCAG_TAGS.join(', ')}, run by \`apps/e2e/recording/a11y.record.ts\` on ${new Date().toISOString().slice(0, 10)} against the production build with the demo seed.`,
    '',
    `Screens: ${results.length}. Elements in violation: ${total}.`,
    '',
    '| Screen | Path | Violations |',
    '|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.name} | \`${r.path}\` | ${
          r.violations.length === 0
            ? '0'
            : r.violations
                .map(
                  (v) =>
                    `${v.id} (${v.impact}, ${v.nodes}): ${v.help}; for example \`${v.targets.join('`, `')}\``,
                )
                .join('; ')
        } |`,
    ),
    '',
  ];
  writeFileSync(REPORT, lines.join('\n'));
  expect(total, lines.join('\n')).toBe(0);
});
