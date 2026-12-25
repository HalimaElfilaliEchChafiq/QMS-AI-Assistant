import { type Locator, type Page, expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { LOW_CLEARANCE_EMAIL, signIn } from './sign-in';

/**
 * The live scenes of the demo video (storyboard in scripts/record_demo.py), one video file per
 * scene. Run by scripts/record_demo.py after its history stage (weeks of
 * earlier conversations, checklists and insights) and after it has warmed the
 * models up; it assembles the video from these files and the timeline each
 * scene writes:
 *   DEMO_OUT=<dir> DEMO_MIC_WAV=<question.wav> RECORD_BASE_URL=http://localhost:3101 \
 *     pnpm --filter web-e2e exec playwright test -c recording demo
 * Each timeline lists marks in milliseconds from the start of that scene's
 * video: "ready" (page loaded; the cut starts here), optional "wait-start" /
 * "wait-end" pairs (also "-2", "-3") around a model call that is sped up in the
 * edit, and "end".
 *
 * The voice question is played into Chromium's fake microphone from
 * DEMO_MIC_WAV, so the real recorder, transcription route and Whisper server
 * run. The certificate attached in the chat is fictional (fixtures/).
 */

const OUT = process.env.DEMO_OUT ?? resolve(__dirname, '../test-results/demo');
const MIC_WAV = process.env.DEMO_MIC_WAV;
/** Human-paced typing. */
const TYPE_MS = 26;
/** Pause on a result so a viewer can read it. */
const READ_MS = 1300;
// Lets the viewer see the save confirm before the cursor moves on.
const SAVED_PAUSE_MS = 600;
/** The spoken question lasts about four seconds; stop a little after it. */
const VOICE_RECORD_MS = 4800;
const MODEL_TIMEOUT_MS = 4 * 60_000;
/** An answer has finished: its source footer, or the abstention message. */
const ANSWERED = /retrieved passages cited|Not found in your QMS documents/;
const SESSION_BUTTONS = 'li button:not([aria-label^="Delete"])';

const PRICE_QUESTION =
  'What price per piece did we agree for the HSG-100 castings in 2026?';

test.describe.configure({ mode: 'serial' });
test.use({
  video: { mode: 'on', size: { width: 1920, height: 1080 } },
  launchOptions: {
    ...(process.env.E2E_BROWSER_PATH
      ? { executablePath: process.env.E2E_BROWSER_PATH }
      : {}),
    args: MIC_WAV
      ? [
          '--use-fake-device-for-media-stream',
          '--use-fake-ui-for-media-stream',
          `--use-file-for-fake-audio-capture=${MIC_WAV}`,
        ]
      : [],
  },
});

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

/** Scrolls the page under the pointer in small steps. */
async function scrollBy(page: Page, pixels: number) {
  const steps = Math.max(1, Math.round(Math.abs(pixels) / 60));
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, Math.sign(pixels) * 60);
    await page.waitForTimeout(55);
  }
}

/** Types a question in the chat box and sends it; marks the model wait around the answer. */
async function ask(page: Page, timeline: Timeline, text: string, suffix = '') {
  const question = page.getByRole('textbox', { name: 'Question' });
  await pointAt(page, question);
  await question.click();
  await question.pressSequentially(text, { delay: TYPE_MS });
  await page.waitForTimeout(350);
  await question.press('Enter');
  timeline.mark(`wait-start${suffix}`);
  await expect(page.getByText(ANSWERED).last()).toBeVisible({
    timeout: MODEL_TIMEOUT_MS,
  });
  timeline.mark(`wait-end${suffix}`);
}

/** Runs one scene in its own browser context and saves its video and timeline. */
function scene(
  name: string,
  body: (page: Page, timeline: Timeline) => Promise<void>,
  session = 'session.json',
) {
  test(name, async ({ browser }) => {
    test.setTimeout(3 * MODEL_TIMEOUT_MS + 2 * 60_000);
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({
      storageState: resolve(OUT, session),
      viewport: { width: 1920, height: 1080 },
      recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } },
      permissions: ['microphone'],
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
  for (const [email, file] of [
    [undefined, 'session.json'],
    [LOW_CLEARANCE_EMAIL, 'session-low.json'],
  ] as const) {
    const context = await browser.newContext({ recordVideo: undefined });
    const page = await context.newPage();
    await signIn(page, email);
    await context.storageState({ path: resolve(OUT, file) });
    await context.close();
  }
  // The "screenshot" attached in the chat: a fictional certificate rendered once.
  const context = await browser.newContext({
    viewport: { width: 1000, height: 1060 },
  });
  const page = await context.newPage();
  await page.goto(
    `file://${resolve(__dirname, 'fixtures', 'supplier-calibration-certificate.html')}`,
  );
  await page.screenshot({
    path: resolve(OUT, 'supplier-certificate.png'),
    fullPage: true,
  });
  await context.close();
});

scene('cockpit', async (page, timeline) => {
  await page.goto('/home');
  await settle(page);
  timeline.mark('ready');
  await page.waitForTimeout(1000);
  await pointAt(page, page.getByText('Open actions', { exact: false }).first());
  await page.waitForTimeout(READ_MS);
  await pointAt(
    page,
    page.getByText('Audit coverage', { exact: false }).first(),
  );
  await page.waitForTimeout(READ_MS);
  // The command palette: Ctrl K, a few letters, Enter.
  await page.keyboard.press('Control+K');
  await page.waitForTimeout(500);
  await page.keyboard.type('ask', { delay: 120 });
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/home\/chat/);
  await settle(page);
  await page.waitForTimeout(900);
});

scene('chat-voice', async (page, timeline) => {
  await page.goto('/home/chat');
  await settle(page);
  timeline.mark('ready');
  // Weeks of earlier conversations in the sidebar.
  const history = page
    .getByRole('navigation', { name: 'Conversations' })
    .locator(SESSION_BUTTONS);
  await pointAt(page, history.nth(4));
  await page.waitForTimeout(1200);
  await pointAt(page, history.nth(1));
  await page.waitForTimeout(800);
  const fresh = page.getByRole('button', { name: 'New conversation' });
  await pointAt(page, fresh);
  await fresh.click();
  await page.waitForTimeout(600);

  const mic = page.getByRole('button', { name: 'Ask by voice' });
  await pointAt(page, mic);
  await mic.click();
  await page.waitForTimeout(VOICE_RECORD_MS);
  const stop = page.getByRole('button', { name: 'Stop recording' });
  await stop.click();
  const question = page.getByRole('textbox', { name: 'Question' });
  await expect(question).not.toHaveValue('', { timeout: 60_000 });
  timeline.mark('transcribed');
  await page.waitForTimeout(READ_MS);
  await question.press('Enter');
  timeline.mark('wait-start');
  await expect(page.getByText(ANSWERED).last()).toBeVisible({
    timeout: MODEL_TIMEOUT_MS,
  });
  timeline.mark('wait-end');
  await page.waitForTimeout(READ_MS * 1.5);
});

scene('chat-followup', async (page, timeline) => {
  await page.goto('/home/chat');
  await settle(page);
  // Continue the voice conversation: the newest one in the sidebar.
  await page
    .getByRole('navigation', { name: 'Conversations' })
    .locator(SESSION_BUTTONS)
    .first()
    .click();
  await settle(page);
  await expect(page.getByText(ANSWERED).first()).toBeVisible();
  timeline.mark('ready');
  await page.waitForTimeout(800);
  await ask(
    page,
    timeline,
    'If those parts already shipped, how fast must we tell the customer?',
  );
  await page.waitForTimeout(READ_MS);
  const chip = page.getByRole('button', { name: /^Source S1:/ }).last();
  await pointAt(page, chip);
  await chip.hover();
  await page.waitForTimeout(READ_MS * 2);
});

scene('chat-image', async (page, timeline) => {
  await page.goto('/home/chat');
  await settle(page);
  timeline.mark('ready');
  const attach = page.getByRole('button', { name: 'Attach a file' });
  await pointAt(page, attach);
  await page.waitForTimeout(400);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles(resolve(OUT, 'supplier-certificate.png'));
  timeline.mark('wait-start');
  await expect(page.getByLabel('Text extracted')).toBeVisible({
    timeout: MODEL_TIMEOUT_MS,
  });
  timeline.mark('wait-end');
  await page.waitForTimeout(700);
  await ask(
    page,
    timeline,
    'Check this certificate against our procedure: is the interval right for an air gauge?',
    '-2',
  );
  await page.waitForTimeout(READ_MS * 2);
  await scrollBy(page, 300);
  await page.waitForTimeout(READ_MS);
});

scene('access-admin', async (page, timeline) => {
  await page.goto('/home/admin/users');
  await settle(page);
  timeline.mark('ready');
  await pointAt(page, page.getByText('What each clearance reads'));
  await page.waitForTimeout(READ_MS);
  const change = page.getByRole('button', {
    name: 'Change clearance of Grace Lee',
  });
  await pointAt(page, change);
  await change.click();
  const dialog = page.getByRole('dialog', { name: 'Change clearance' });
  await expect(dialog).toBeVisible();
  const medium = dialog.getByRole('radio', { name: /Medium/ });
  await pointAt(page, medium);
  await medium.check();
  await page.waitForTimeout(READ_MS);
  await page.keyboard.press('Escape');

  await page.goto('/home/admin/documents');
  await settle(page);
  await pointAt(page, page.getByRole('columnheader', { name: /Criticality/ }));
  await page.waitForTimeout(900);
  const upload = page.getByRole('button', { name: 'Upload document' }).first();
  await pointAt(page, upload);
  await upload.click();
  const form = page.getByRole('dialog', { name: 'Upload document' });
  await expect(form).toBeVisible();
  const high = form.getByRole('radio', { name: /High/ });
  await pointAt(page, high);
  await high.check();
  await page.waitForTimeout(READ_MS);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
});

for (const [name, session] of [
  ['access-high', 'session.json'],
  ['access-low', 'session-low.json'],
] as const) {
  scene(
    name,
    async (page, timeline) => {
      await page.goto('/home/chat');
      await settle(page);
      timeline.mark('ready');
      await ask(page, timeline, PRICE_QUESTION);
      await page.waitForTimeout(READ_MS * 2);
    },
    session,
  );
}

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

scene('eightd', async (page, timeline) => {
  await page.goto('/home/8d');
  await settle(page);
  timeline.mark('ready');
  await page.waitForTimeout(900);
  const report = page.getByRole('link', { name: '8D-2026-017' });
  await pointAt(page, report);
  await report.click();
  await settle(page);
  const d4 = page.getByRole('button', { name: /D4/ });
  await pointAt(page, d4);
  await d4.click();
  await page.waitForTimeout(READ_MS * 1.5);
  await page.mouse.move(1250, 700, { steps: 20 });
  await scrollBy(page, 540);
  await page.waitForTimeout(READ_MS * 2);
});

scene('verify', async (page, timeline) => {
  await page.goto('/home/verify');
  await settle(page);
  timeline.mark('ready');
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles(
      resolve(__dirname, 'fixtures', 'WI-MCH-022-air-gauge-handling-draft.md'),
    );
  await page.waitForTimeout(700);
  const filter = page.getByRole('searchbox', { name: 'Filter requirements' });
  await pointAt(page, filter);
  await filter.click();
  await filter.pressSequentially('7.1.5', { delay: 90 });
  await page.waitForTimeout(500);
  for (const clause of [
    /^7\.1\.5 Monitoring/,
    /^7\.1\.5\.1\.1 Measurement system analysis/,
    /^7\.1\.5\.2\.1 Calibration/,
  ]) {
    const box = page.getByRole('checkbox', { name: clause });
    await pointAt(page, box);
    await box.check();
    await page.waitForTimeout(250);
  }
  const check = page.getByRole('button', { name: /^Check 3 requirements$/ });
  await pointAt(page, check);
  await check.click();
  timeline.mark('wait-start');
  await expect(
    page.locator('section[aria-labelledby="results-title"]'),
  ).toBeVisible({ timeout: MODEL_TIMEOUT_MS });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, {
    timeout: MODEL_TIMEOUT_MS,
  });
  timeline.mark('wait-end');
  await page.waitForTimeout(READ_MS * 1.5);
  await page.mouse.move(1300, 600, { steps: 20 });
  await scrollBy(page, 420);
  await page.waitForTimeout(READ_MS * 1.5);
});

scene('audit', async (page, timeline) => {
  await page.goto('/home/audit');
  await settle(page);
  timeline.mark('ready');
  await page.waitForTimeout(1200);
  await pointAt(page, page.getByText('Clauses covered').first());
  await page.waitForTimeout(READ_MS);
  const checklists = page.getByRole('link', { name: /Procedure checklists/ });
  await pointAt(page, checklists);
  await checklists.click();
  await settle(page);
  await page.waitForTimeout(800);
  const first = page
    .getByRole('button', { name: /HSG-100|Calibration/ })
    .first();
  if (await first.isVisible()) {
    await pointAt(page, first);
    await first.click();
  }
  await page.waitForTimeout(READ_MS * 2);
});

scene('admin', async (page, timeline) => {
  await page.goto('/home/admin/settings');
  await settle(page);
  timeline.mark('ready');
  await pointAt(page, page.getByText('Where the model runs'));
  await page.waitForTimeout(900);
  await pointAt(page, page.getByRole('radio', { name: /Cloud/ }));
  await page.waitForTimeout(READ_MS);
  await page.goto('/home/admin/audit');
  await settle(page);
  await page.mouse.move(1100, 600, { steps: 20 });
  await page.waitForTimeout(READ_MS * 1.5);
});
