import { type Page, expect, test } from '@playwright/test';
import { resolve } from 'node:path';

/**
 * Captures the key screens at 1920x1080 into docs/screenshots for the design
 * review (CLAUDE.md C.3). Needs the running app with the demo seed:
 *   RECORD_BASE_URL=http://localhost:3100 pnpm --filter web-e2e exec playwright test -c recording screens
 * The document check runs the local model, so Ollama must be up.
 */

const EMAIL = 'quality.manager@atlas-components.example';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'QualityPilot-demo-2026';
const OUT = resolve(__dirname, '../../../docs/screenshots');
const CORPUS = resolve(__dirname, '../../../packages/eval/corpus');

/** Settle time after data has loaded, so transitions finish before the capture. */
const SETTLE_MS = 600;
/** The document check asks the local model about four requirements. */
const CHECK_TIMEOUT_MS = 4 * 60 * 1000;

test.use({ video: 'off' });

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.animate-pulse')).toHaveCount(0, {
    timeout: 30_000,
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(SETTLE_MS);
}

async function shot(page: Page, name: string) {
  await settle(page);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

/** Scrolls the page's main scroll container so `locator` sits near the top. */
async function scrollTo(page: Page, text: string) {
  await page.getByText(text, { exact: true }).first().scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const scroller = [...document.querySelectorAll('div')].find(
      (d) =>
        getComputedStyle(d).overflowY === 'auto' &&
        d.scrollHeight > d.clientHeight,
    );
    if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop + 300);
  });
}

test('capture key screens', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await page.goto('/auth/sign-in');
  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/home**');

  await page.goto('/home');
  await shot(page, 'cockpit');

  await page.goto('/home/chat');
  await settle(page);
  await page
    .getByRole('button', { name: /What does our procedure require/ })
    .first()
    .click();
  await shot(page, 'chat');

  await page.goto('/home/pfmea');
  await shot(page, 'pfmea-list');

  await page.getByRole('link', { name: 'HSG-100 housing line' }).click();
  await page.waitForURL('**/home/pfmea/**');
  await shot(page, 'pfmea-grid');
  await page.evaluate(() => {
    const grid = [...document.querySelectorAll('div')].find(
      (d) =>
        getComputedStyle(d).overflowX === 'auto' &&
        d.scrollWidth > d.clientWidth,
    );
    if (grid) grid.scrollLeft = grid.scrollWidth;
  });
  await shot(page, 'pfmea-grid-optimization');

  await page.goto('/home/verify');
  await settle(page);
  await page
    .locator('input[type="file"]')
    .setInputFiles(`${CORPUS}/PR-QA-08-calibration.md`);
  for (const clause of ['7.1.5', '7.1.5.1.1', '7.5', '10.2']) {
    await page
      .locator('label', { has: page.getByText(clause, { exact: true }) })
      .getByRole('checkbox')
      .click();
  }
  await page.getByRole('button', { name: /^Check 4 requirements$/ }).click();
  await expect(page.getByText(/requirements against \d+ passages/)).toBeVisible(
    { timeout: CHECK_TIMEOUT_MS },
  );
  await shot(page, 'document-check');

  await page.goto('/home/8d');
  await shot(page, '8d-list');

  await page.getByRole('link', { name: '8D-2026-017' }).click();
  await page.waitForURL('**/home/8d/**');
  await settle(page);
  await page.getByRole('button', { name: /Root cause/ }).click();
  await shot(page, '8d-root-cause');
  await scrollTo(page, 'Ishikawa diagram');
  await shot(page, '8d-ishikawa');

  await page.goto('/home/audit');
  await shot(page, 'audit-programme');

  for (const [path, name] of [
    ['/home/admin/documents', 'admin-documents'],
    ['/home/admin/users', 'admin-users'],
    ['/home/admin/audit', 'admin-audit-trail'],
    ['/home/admin/insights', 'admin-insights'],
    ['/home/admin/sharepoint', 'admin-sharepoint'],
    ['/home/admin/settings', 'admin-settings'],
  ] as const) {
    await page.goto(path);
    await shot(page, name);
  }
});
