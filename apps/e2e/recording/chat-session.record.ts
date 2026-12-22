import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

const QUESTIONS = [
  'What does our procedure require for measurement-system analysis?',
  'How do we handle a customer complaint, and how fast must containment start?',
  'Which records must be kept after a calibration is found out of tolerance?',
];

/** Human-paced typing, as in the demo recording. */
const TYPING_DELAY_MS = 40;
/** Pause on each finished answer. */
const READ_PAUSE_MS = 1500;

test('full chat session', async ({ page }) => {
  await signIn(page);

  await page.goto('/home/chat');
  const input = page.getByPlaceholder('Ask about your QMS documents');
  for (const question of QUESTIONS) {
    await input.click();
    await input.pressSequentially(question, { delay: TYPING_DELAY_MS });
    const answer = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/chat' &&
        r.request().method() === 'POST',
    );
    await input.press('Enter');
    const response = await answer;
    expect(response.status()).toBe(200);
    await response.finished();
    await page.waitForTimeout(READ_PAUSE_MS);
  }
});
