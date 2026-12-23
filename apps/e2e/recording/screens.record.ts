import { type Page, expect, test } from '@playwright/test';
import { resolve } from 'node:path';

import { signIn } from './sign-in';

/**
 * Captures the key screens at 1920x1080 into docs/screenshots for the design
 * review (CLAUDE.md C.3). Needs the demo seed and a production build, which
 * logs no dev-only hydration warnings (docs/AUDIT.md, open issues):
 *   NEXT_DIST_DIR=.next-prod pnpm --filter web exec next build
 *   NEXT_DIST_DIR=.next-prod pnpm --filter web exec next start -p 3101
 *   RECORD_BASE_URL=http://localhost:3101 pnpm --filter web-e2e exec playwright test -c recording screens
 * The document check runs the local model, so Ollama must be up.
 */

const OUT = resolve(__dirname, '../../../docs/screenshots');
const CORPUS = resolve(__dirname, '../../../packages/eval/corpus');

/** Settle time after data has loaded, so transitions finish before the capture. */
const SETTLE_MS = 600;
/** The chat question of the storyboard, answered by the local model. */
const CHAT_QUESTION =
  'What does our procedure require for measurement-system analysis?';
/**
 * Earlier questions, each asked in its own conversation so the history list
 * shows real sessions answered by the model, not seeded text.
 */
const HISTORY_QUESTIONS = [
  'Who decides the disposition of quarantined product?',
  'When may product that misses a customer specification be shipped?',
  'Who approves the closure of an 8D, and by when?',
];
const ANSWER_TIMEOUT_MS = 2 * 60 * 1000;
/** The document check asks the local model about three requirements. */
const CHECK_TIMEOUT_MS = 4 * 60 * 1000;
/** Insights: one model call over every record, plus at most one repair. */
const DRAFT_TIMEOUT_MS = 4 * 60 * 1000;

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

/** Scrolls so the element with exactly `text` starts at the top of its scroll container, nothing above it clipped. */
async function scrollTo(page: Page, text: string) {
  await page
    .getByText(text, { exact: true })
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'start' }));
}

/**
 * Opens a record by its link's address rather than a click: one run stalled
 * for ten minutes on a client-side navigation that never started, and the
 * capture is about the page, not the router.
 */
async function openLink(page: Page, name: string) {
  const href = await page
    .getByRole('link', { name, exact: true })
    .getAttribute('href');
  expect(href).toBeTruthy();
  await page.goto(href!);
}

test('capture key screens', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await signIn(page);

  await page.goto('/home');
  await shot(page, 'cockpit');

  // Before the questions below: they are logged at the capture's clock time,
  // all within a minute, which would push the seeded history off the screen.
  await page.goto('/home/admin/audit');
  await shot(page, 'admin-audit-trail');

  // The storyboard question (CLAUDE.md A.4) comes last, so it is the newest
  // conversation; it is typed rather than picked from the suggestions, which
  // change with the corpus.
  for (const question of [...HISTORY_QUESTIONS, CHAT_QUESTION]) {
    await page.goto('/home/chat');
    await settle(page);
    const box = page.getByPlaceholder('Ask about your QMS documents');
    await box.fill(question);
    await box.press('Enter');
    await expect(page.getByText(/retrieved passages cited/)).toBeVisible({
      timeout: ANSWER_TIMEOUT_MS,
    });
  }
  await shot(page, 'chat');

  await page.goto('/home/pfmea');
  await shot(page, 'pfmea-list');

  await openLink(page, 'HSG-100 housing line');
  await shot(page, 'pfmea-grid');
  await page.getByRole('button', { name: 'Optimisation', exact: true }).click();
  await shot(page, 'pfmea-grid-optimization');

  await page.goto('/home/verify');
  await settle(page);
  await page
    .locator('input[type="file"]')
    .setInputFiles(`${CORPUS}/PR-QA-08-calibration.md`);
  // Requirements a calibration procedure must answer itself: its equipment
  // (7.1.5), the suspect product it finds (8.7) and its records (7.5). MSA has
  // its own procedure (PR-QA-07).
  for (const clause of ['7.1.5', '8.7', '7.5']) {
    await page
      .locator('label', { has: page.getByText(clause, { exact: true }) })
      .getByRole('checkbox')
      .click();
  }
  await page.getByRole('button', { name: /^Check 3 requirements$/ }).click();
  await expect(page.getByText(/requirements against \d+ passages/)).toBeVisible(
    { timeout: CHECK_TIMEOUT_MS },
  );
  // Back to the top of every vertical scroller (overflow-y only, not the horizontal table wrappers).
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('div')) {
      const style = getComputedStyle(d);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        d.scrollHeight > d.clientHeight
      )
        d.scrollTop = 0;
    }
  });
  await shot(page, 'document-check');

  await page.goto('/home/8d');
  await shot(page, '8d-list');

  await openLink(page, '8D-2026-017');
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
    ['/home/admin/sharepoint', 'admin-sharepoint'],
    ['/home/admin/settings', 'admin-settings'],
  ] as const) {
    await page.goto(path);
    await shot(page, name);
  }

  // Insights are drafted by the local model and are not part of the seed:
  // clear earlier drafts so the capture shows one run of the current prompt.
  const listed = await page.request.get('/api/qms/insights');
  expect(listed.ok()).toBe(true);
  const { insights } = (await listed.json()) as { insights: { id: string }[] };
  for (const { id } of insights) {
    const removed = await page.request.delete(`/api/qms/insights?id=${id}`);
    expect(removed.ok()).toBe(true);
  }
  await page.goto('/home/admin/insights');
  await settle(page);
  await page.getByRole('button', { name: 'Draft insights' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Drafted by the model/ })).toBeVisible({
    timeout: DRAFT_TIMEOUT_MS,
  });
  await shot(page, 'admin-insights');
});
