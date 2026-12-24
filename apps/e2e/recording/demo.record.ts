import { type Locator, type Page, expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { signIn } from './sign-in';

/**
 * The live scenes of the demo video (storyboard in scripts/record_demo.py), one video file per
 * scene. Run by scripts/record_demo.py, which warms the models up first and
 * assembles the video from these files and the timeline each scene writes:
 *   DEMO_OUT=<dir> RECORD_BASE_URL=http://localhost:3101 \
 *     pnpm --filter web-e2e exec playwright test -c recording demo
 * Each timeline lists marks in milliseconds from the start of that scene's
 * video: "ready" (page loaded; the cut starts here), optional "wait-start" /
 * "wait-end" around a model call that is sped up in the edit, and "end".
 */

const OUT = process.env.DEMO_OUT ?? resolve(__dirname, '../test-results/demo');
/** Human-paced typing. */
const TYPE_MS = 42;
/** Pause on a result so a viewer can read it. */
const READ_MS = 1800;
// Lets the viewer see the save confirm before the cursor moves on.
const SAVED_PAUSE_MS = 600;
const MODEL_TIMEOUT_MS = 4 * 60_000;

test.describe.configure({ mode: 'serial' });
test.use({ video: { mode: 'on', size: { width: 1920, height: 1080 } } });

/**
 * A visible cursor: Playwright's video does not draw the pointer. Colours are
 * CSS system colours, so the overlay adds no colour of its own to the product.
 */
const CURSOR_SCRIPT = `
  addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div');
    c.id = 'qp-demo-cursor';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M2 2 L2 18 L7 13.5 L10.5 20.5 L13 19.3 L9.6 12.4 L16 12.4 Z" fill="CanvasText" stroke="Canvas" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none', transform: 'translate(-100px,-100px)' });
    document.body.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
  });
`;

class Timeline {
  private readonly t0 = Date.now();
  readonly marks: Array<{ name: string; ms: number }> = [];
  mark(name: string) {
    this.marks.push({ name, ms: Date.now() - this.t0 });
  }
}

/** Moves the pointer to the centre of a locator in small steps, as a person would. */
async function pointAt(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('target is not visible');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 28,
  });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.animate-pulse')).toHaveCount(0, {
    timeout: 30_000,
  });
}

/** Runs one scene in its own browser context and saves its video and timeline. */
function scene(
  name: string,
  body: (page: Page, timeline: Timeline) => Promise<void>,
) {
  test(name, async ({ browser }) => {
    test.setTimeout(MODEL_TIMEOUT_MS + 2 * 60_000);
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({
      storageState: resolve(OUT, 'session.json'),
      viewport: { width: 1920, height: 1080 },
      recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } },
    });
    await context.addInitScript(CURSOR_SCRIPT);
    const page = await context.newPage();
    const timeline = new Timeline();
    await page.mouse.move(960, 600);
    await body(page, timeline);
    timeline.mark('end');
    const video = page.video();
    await context.close();
    await video?.saveAs(resolve(OUT, `${name}.webm`));
    await video?.delete();
    writeFileSync(
      resolve(OUT, `${name}.json`),
      `${JSON.stringify({ scene: name, marks: timeline.marks }, null, 2)}\n`,
    );
  });
}

test('sign in', async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const context = await browser.newContext({ recordVideo: undefined });
  const page = await context.newPage();
  await signIn(page);
  await context.storageState({ path: resolve(OUT, 'session.json') });
  await context.close();
});

scene('cockpit', async (page, timeline) => {
  await page.goto('/home');
  await settle(page);
  timeline.mark('ready');
  await page.waitForTimeout(1200);
  const heatmap = page.getByText('Audit coverage', { exact: false }).first();
  await pointAt(page, heatmap);
  await page.waitForTimeout(READ_MS);
  const actions = page.getByText('Open actions', { exact: false }).first();
  await pointAt(page, actions);
  await page.waitForTimeout(READ_MS * 2);
});

scene('chat', async (page, timeline) => {
  await page.goto('/home/chat');
  await settle(page);
  timeline.mark('ready');
  const question = page.getByRole('textbox', { name: 'Question' });
  await pointAt(page, question);
  await question.click();
  await question.pressSequentially(
    'What does our procedure require for measurement-system analysis?',
    { delay: TYPE_MS },
  );
  await page.waitForTimeout(400);
  await question.press('Enter');
  timeline.mark('asked');
  await expect(page.getByText(/retrieved passages cited/)).toBeVisible({
    timeout: MODEL_TIMEOUT_MS,
  });
  timeline.mark('answered');
  await page.waitForTimeout(READ_MS);
  const chip = page.getByRole('button', { name: /^Source S1:/ }).first();
  await pointAt(page, chip);
  await chip.hover();
  await page.waitForTimeout(READ_MS * 2);
});

scene('pfmea', async (page, timeline) => {
  await page.goto('/home/pfmea');
  await settle(page);
  timeline.mark('ready');
  const create = page.getByRole('button', { name: 'New PFMEA' });
  await pointAt(page, create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'New PFMEA' });
  await dialog
    .getByLabel('Process')
    .pressSequentially('Bracket machining: saw, drill, deburr, inspect', {
      delay: TYPE_MS,
    });
  await dialog
    .getByLabel('Product')
    .pressSequentially('BR-100 mounting bracket', { delay: TYPE_MS });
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
  await page.waitForTimeout(800);
  const generate = dialog.getByRole('button', { name: 'Generate rows' });
  await pointAt(page, generate);
  await generate.click();
  timeline.mark('wait-start');
  await page.waitForURL(/\/home\/pfmea\/[0-9a-f-]{36}$/, {
    timeout: MODEL_TIMEOUT_MS,
  });
  await settle(page);
  timeline.mark('wait-end');
  await page.waitForTimeout(READ_MS);

  // Raise the occurrence of row 1 and watch the Action Priority follow.
  const occurrence = page.getByRole('textbox', {
    name: 'Occurrence, row 1, 1 to 10',
  });
  await pointAt(page, occurrence);
  await occurrence.click();
  await page.waitForTimeout(400);
  await occurrence.pressSequentially('9', { delay: 200 });
  timeline.mark('edited');
  await page.waitForTimeout(READ_MS * 1.5);

  // Export takes saved data only, so save the edit first.
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await pointAt(page, save);
  await save.click();
  const exportButton = page.getByRole('button', { name: 'Export to Excel' });
  await expect(exportButton).toBeEnabled({ timeout: 15_000 });
  await page.waitForTimeout(SAVED_PAUSE_MS);
  await pointAt(page, exportButton);
  const download = page.waitForEvent('download');
  await exportButton.click();
  await download;
  await page.waitForTimeout(READ_MS);
});

scene('audit', async (page, timeline) => {
  await page.goto('/home/audit');
  await settle(page);
  timeline.mark('ready');
  await page.waitForTimeout(1500);
  await pointAt(page, page.getByText('Clauses covered').first());
  await page.waitForTimeout(READ_MS);
  await page.mouse.move(1100, 700, { steps: 20 });
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(READ_MS * 2);
});
