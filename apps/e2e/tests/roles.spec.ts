import { E2E_PREFIX, USERS, expect, signIn, test } from './fixtures';

/**
 * Role and clearance scenarios: what a low-clearance user, a regular user and
 * an anonymous visitor must not reach. MR-2026-09 (management review) and
 * SPA-2026 (supplier prices) are high-criticality documents of the demo seed;
 * CP-HSG-100 (control plan), IAR-2026-03 (machining audit) and PR-PUR-02
 * (supplier selection) are medium; PR-QA-08 (calibration) is low and readable
 * by everyone.
 */
const RESTRICTED_QUERY =
  'management review September decisions and supplier price agreement';
const RESTRICTED_TITLES = /Management Review Minutes|Supplier Price Agreement/;
const MEDIUM_QUERY =
  'production control plan housing HSG-100, internal audit of the machining process, supplier selection and monitoring';
// Titles come back with their document code first ("CP-HSG-100 Production ...").
const MEDIUM_TITLES =
  /^(CP-HSG-100 Production Control Plan for Housing HSG-100|IAR-2026-03 Internal Audit Report, Machining Process|PR-PUR-02 Supplier Selection and Monitoring)$/;

type SearchHit = { document?: { title?: string } | null };

async function searchTitles(
  page: import('@playwright/test').Page,
  query: string,
) {
  const response = await page.request.post('/api/search', {
    data: { query, options: { limit: 50 } },
  });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { results?: SearchHit[] };
  return (body.results ?? []).map((hit) => hit.document?.title ?? '');
}

test.describe('low-clearance user', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, USERS.low);
  });

  test('search never returns a high-criticality document', async ({ page }) => {
    const titles = await searchTitles(page, RESTRICTED_QUERY);
    expect(titles.length).toBeGreaterThan(0);
    for (const title of titles) expect(title).not.toMatch(RESTRICTED_TITLES);
  });

  test('search never returns a medium-criticality document', async ({
    page,
  }) => {
    const titles = await searchTitles(page, MEDIUM_QUERY);
    expect(titles.length).toBeGreaterThan(0);
    for (const title of titles) expect(title).not.toMatch(MEDIUM_TITLES);
  });

  test(
    'a chat answer never cites a high-criticality document',
    { tag: '@model' },
    async ({ page }) => {
      test.setTimeout(4 * 60_000);
      await page.goto('/home/chat');
      const question = page.getByRole('textbox', { name: 'Question' });
      await question.fill(
        `${E2E_PREFIX} check: what did the September 2026 management review decide?`,
      );
      const done = page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/chat',
      );
      await question.press('Enter');
      await (await done).finished();
      const answer = page.locator('article').last();
      await expect(answer).not.toHaveAttribute('aria-busy', 'true', {
        timeout: 4 * 60_000,
      });
      await expect(
        answer.getByRole('button', { name: RESTRICTED_TITLES }),
      ).toHaveCount(0);
    },
  );

  test('administration pages send the user back to the cockpit', async ({
    page,
  }) => {
    for (const path of [
      '/home/admin/documents',
      '/home/admin/users',
      '/home/admin/settings',
      '/home/admin/audit',
    ]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/home\/?$/);
    }
    await expect(
      page.getByRole('button', { name: 'Administration' }),
    ).toHaveCount(0);
  });

  test('administration APIs refuse the request', async ({ page }) => {
    for (const path of [
      '/api/admin/documents',
      '/api/admin/users',
      '/api/admin/llm-config',
      '/api/admin/audit',
    ]) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(403);
    }
    const promote = await page.request.patch(
      '/api/admin/users/00000000-0000-0000-0000-000000000000',
      { data: { role: 'admin', criticality_level: 'high' } },
    );
    expect(promote.status()).toBe(403);
  });
});

test.describe('positive control', () => {
  test('the high-clearance admin finds the restricted documents', async ({
    page,
  }) => {
    await signIn(page, USERS.admin);
    const titles = await searchTitles(page, RESTRICTED_QUERY);
    expect(titles.some((title) => RESTRICTED_TITLES.test(title))).toBe(true);
    const medium = await searchTitles(page, MEDIUM_QUERY);
    expect(medium.some((title) => MEDIUM_TITLES.test(title))).toBe(true);
  });
});

test.describe('medium-clearance user', () => {
  test('sees medium documents but not high ones', async ({ page }) => {
    await signIn(page, USERS.medium);
    const titles = await searchTitles(page, MEDIUM_QUERY);
    expect(titles).toContain(
      'CP-HSG-100 Production Control Plan for Housing HSG-100',
    );
    const high = await searchTitles(page, RESTRICTED_QUERY);
    expect(high.length).toBeGreaterThan(0);
    for (const title of [...titles, ...high])
      expect(title).not.toMatch(RESTRICTED_TITLES);
  });
});

test.describe('anonymous visitor', () => {
  test('is sent to sign-in and refused by the APIs', async ({ page }) => {
    await page.goto('/home');
    await expect(page).toHaveURL(/\/auth\/sign-in/);
    const search = await page.request.post('/api/search', {
      data: { query: 'calibration' },
    });
    expect(search.status()).toBe(401);
  });
});
