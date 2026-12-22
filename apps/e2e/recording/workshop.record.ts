import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Every story of the component workshop (apps/web/.ladle): an axe-core scan
 * (WCAG 2.2 A and AA) and a snapshot in docs/screenshots/workshop/. Needs the
 * built workshop served by `ladle preview`:
 *   pnpm --filter web workshop:build
 *   pnpm --filter web exec ladle preview --config .ladle -p 61000
 *   WORKSHOP_URL=http://localhost:61000 pnpm --filter web-e2e exec playwright test -c recording workshop
 */
const WORKSHOP_URL = process.env.WORKSHOP_URL ?? 'http://localhost:61000';
const META = resolve(__dirname, '../../web/.ladle/build/meta.json');
const SNAPSHOTS = resolve(__dirname, '../../../docs/screenshots/workshop');
const REPORT = resolve(__dirname, '../../../reports/workshop-a11y.md');
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.use({ video: 'off', viewport: { width: 1440, height: 900 } });

test('axe scan and snapshot of every story', async ({ page }) => {
  const { stories } = JSON.parse(readFileSync(META, 'utf8')) as {
    stories: Record<string, unknown>;
  };
  const ids = Object.keys(stories).sort();
  expect(ids.length).toBeGreaterThan(0);
  const rows: string[] = [];
  let total = 0;
  for (const id of ids) {
    await page.goto(`${WORKSHOP_URL}/?story=${id}&mode=preview`);
    await page.waitForLoadState('networkidle');
    const result = await new AxeBuilder({ page })
      .withTags(WCAG_TAGS)
      // Preview mode renders the story alone in Ladle's root element.
      .include('#ladle-root')
      .analyze();
    const nodes = result.violations.reduce((n, v) => n + v.nodes.length, 0);
    total += nodes;
    rows.push(
      `| ${id} | ${
        nodes === 0
          ? '0'
          : result.violations
              .map((v) => `${v.id} (${v.impact ?? 'unknown'}, ${v.nodes.length})`)
              .join('; ')
      } |`,
    );
    await page.screenshot({ path: `${SNAPSHOTS}/${id}.png`, fullPage: true });
  }
  const report = [
    '# Component workshop accessibility scan',
    '',
    `axe-core rules tagged ${WCAG_TAGS.join(', ')} on every story of \`apps/web/.ladle\`, run by \`apps/e2e/recording/workshop.record.ts\` on ${new Date().toISOString().slice(0, 10)}. Snapshots: \`docs/screenshots/workshop/\`.`,
    '',
    `Stories: ${ids.length}. Elements in violation: ${total}.`,
    '',
    '| Story | Violations |',
    '|---|---|',
    ...rows,
    '',
  ].join('\n');
  writeFileSync(REPORT, report);
  expect(total, report).toBe(0);
});
