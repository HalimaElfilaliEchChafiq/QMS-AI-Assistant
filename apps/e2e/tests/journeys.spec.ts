import path from 'node:path';
import readXlsxFile from 'read-excel-file/node';

import { computeActionPriority } from '@kit/quality/action-priority';

import { E2E_PREFIX, USERS, expect, signIn, test } from './fixtures';

/**
 * The main user journeys, in order, as the admin of the
 * demo seed: upload a procedure, ask a clause question about it, generate a
 * PFMEA for a four-step process, export it to Excel, check a procedure
 * against a requirement. They need the local models (Ollama with the
 * configured LLM and embedder, the reranker) because every step goes through
 * them. Records they create carry the E2E prefix and are removed by
 * global-teardown.ts.
 */
test.describe.configure({ mode: 'serial' });

/** Tag for `--grep-invert @model` when no local language model is running. */
const MODEL = { tag: '@model' };

const PROCEDURE = path.join(
  __dirname,
  'fixtures',
  'WI-ASM-031-nutrunner-verification.md',
);
const PROCEDURE_TITLE = `${E2E_PREFIX} WI-ASM-031 Nutrunner verification at station 30`;

/** Generation and checks run on the local model: allow minutes, not seconds. */
const MODEL_TIMEOUT_MS = 4 * 60_000;

test.beforeEach(async ({ page }) => {
  await signIn(page, USERS.admin);
});

test(
  'upload a procedure and find it in the document register',
  MODEL,
  async ({ page }) => {
    test.setTimeout(MODEL_TIMEOUT_MS);
    await page.goto('/home/admin/documents');
    await page
      .getByRole('button', { name: /upload/i })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'Upload document' });
    await dialog.locator('input[type="file"]').setInputFiles(PROCEDURE);
    await dialog.getByRole('radio', { name: /^Low/ }).check();
    await dialog.getByRole('textbox', { name: 'Title' }).fill(PROCEDURE_TITLE);
    await dialog
      .getByRole('textbox', { name: 'Type' })
      .fill('Work instruction');
    await dialog.getByRole('textbox', { name: 'Owner' }).fill('Assembly lead');
    await dialog.getByRole('button', { name: 'Upload and index' }).click();
    await expect(dialog).toBeHidden({ timeout: MODEL_TIMEOUT_MS });
    await expect(page.getByText(PROCEDURE_TITLE).first()).toBeVisible();
  },
);

test(
  'ask a clause question and get a cited answer from that procedure',
  MODEL,
  async ({ page }) => {
    test.setTimeout(MODEL_TIMEOUT_MS);
    await page.goto('/home/chat');
    const question = page.getByRole('textbox', { name: 'Question' });
    await question.fill(
      `${E2E_PREFIX} check: how often are the nutrunners at station 30 verified against the reference transducer, and what is the limit?`,
    );
    const response = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/chat' &&
        r.request().method() === 'POST',
    );
    await question.press('Enter');
    expect((await response).status()).toBe(200);
    // Citation chips name the document and clause of each cited passage.
    const chip = page.getByRole('button', {
      name: new RegExp(`Source S\\d+: ${PROCEDURE_TITLE}`),
    });
    await expect(chip.first()).toBeVisible({ timeout: MODEL_TIMEOUT_MS });
    await expect(page.getByLabel('Cited sources')).toBeVisible({
      timeout: MODEL_TIMEOUT_MS,
    });
    await expect(page.locator('article').last()).toContainText(
      /3 ?(%|percent)/,
    );
  },
);

test(
  'generate a PFMEA for a four-step process and export it to Excel',
  MODEL,
  async ({ page }) => {
    test.setTimeout(MODEL_TIMEOUT_MS);
    await page.goto('/home/pfmea');
    await page.getByRole('button', { name: 'New PFMEA' }).click();
    const dialog = page.getByRole('dialog', { name: 'New PFMEA' });
    await dialog
      .getByLabel('Process')
      .fill(`${E2E_PREFIX} Bracket machining: saw, drill, deburr, inspect`);
    await dialog.getByLabel('Product').fill('BR-100 mounting bracket');
    await dialog
      .getByLabel('Failure concerns, one per line')
      .fill(
        [
          'Saw: bar cut too short',
          'Drill: hole position out of tolerance',
          'Deburr: burr left on the cut edge',
          'Inspect: undersize hole not detected',
        ].join('\n'),
      );
    await dialog.getByRole('button', { name: 'Generate rows' }).click();
    await page.waitForURL(/\/home\/pfmea\/[0-9a-f-]{36}$/, {
      timeout: MODEL_TIMEOUT_MS,
    });

    // Every generated row has an Action Priority computed by code: the AP
    // filter counts add up to the row count.
    const count = async (name: RegExp) => {
      const label = await page
        .getByRole('button', { name })
        .first()
        .innerText();
      return Number(/(\d+)\s*$/.exec(label.trim())?.[1] ?? Number.NaN);
    };
    const all = await count(/^All \d+$/);
    expect(all).toBeGreaterThanOrEqual(4);
    const byPriority = await Promise.all(
      [/^AP High \d+$/, /^AP Medium \d+$/, /^AP Low \d+$/].map(count),
    );
    expect(byPriority.reduce((a, b) => a + b, 0)).toBe(all);
    await expect(
      page.getByText(
        'Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.',
      ),
    ).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export to Excel' }).click();
    const file = await (await download).path();
    const [sheet] = await readXlsxFile(file);
    const data = sheet!.data as unknown[][];
    const cells = data.flat().map((cell) => String(cell ?? ''));
    expect(cells).toContain('BR-100 mounting bracket');
    expect(cells).toContain(
      'Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.',
    );
    // One body row per generated row, and each row's AP is the one the
    // AIAG-VDA table gives for its S, O and D (the first S/O/D/AP columns;
    // the later ones are the optimisation ratings).
    const headerIndex = data.findIndex((r) => r.includes('Failure mode (FM)'));
    const header = data[headerIndex]!.map((c) => String(c ?? ''));
    const body = data.slice(headerIndex + 1).filter((r) => r.some((c) => c));
    expect(body.length).toBe(all);
    const [s, o, d, ap] = ['S', 'O', 'D', 'AP'].map((h) => header.indexOf(h));
    for (const row of body)
      expect(row[ap!]).toBe(
        computeActionPriority(
          Number(row[s!]),
          Number(row[o!]),
          Number(row[d!]),
        ),
      );
  },
);

test(
  'check a procedure against a requirement and get a quoted finding',
  MODEL,
  async ({ page }) => {
    test.setTimeout(MODEL_TIMEOUT_MS);
    await page.goto('/home/verify');
    await page
      .getByRole('complementary', { name: 'Check setup' })
      .locator('input[type="file"]')
      .setInputFiles(PROCEDURE);
    await page
      .getByRole('searchbox', { name: 'Filter requirements' })
      .fill('7.1.5');
    await page
      .getByRole('checkbox', {
        name: /^7\.1\.5 Monitoring and measuring resources/,
      })
      .check();
    await page.getByRole('button', { name: 'Check 1 requirements' }).click();
    const results = page.locator('[aria-live="polite"]').first();
    await expect(results.getByText('7.1.5').first()).toBeVisible({
      timeout: MODEL_TIMEOUT_MS,
    });
    await expect(
      results
        .getByText(/^(Met|Partial|Missing|Referred|Needs review)$/i)
        .first(),
    ).toBeVisible();
  },
);
