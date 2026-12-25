import { type Page, expect } from '@playwright/test';

// Demo account from packages/eval/src/demo-seed.ts (local only).
export const DEMO_EMAIL = 'maya.okafor@atlas-components.example';
/** A low-clearance colleague, for the access scenes. */
export const LOW_CLEARANCE_EMAIL = 'lena.brandt@atlas-components.example';
export const DEMO_PASSWORD =
  process.env.DEMO_PASSWORD ?? 'QualityPilot-demo-2026';

/** Signing in on a cold dev server includes compiling the home page. */
const SIGN_IN_TIMEOUT_MS = 60_000;

/**
 * Signs in once the form has hydrated: a value typed before hydration is reset
 * by React, which leaves the email empty and the form never submits.
 */
export async function signIn(page: Page, emailAddress = DEMO_EMAIL) {
  await page.goto('/auth/sign-in');
  await page.waitForLoadState('networkidle');
  const email = page.locator('input[name="email"]');
  const password = page.locator('input[name="password"]');
  await expect(async () => {
    await email.fill(emailAddress);
    await password.fill(DEMO_PASSWORD);
    await expect(email).toHaveValue(emailAddress, { timeout: 1000 });
  }).toPass({ timeout: SIGN_IN_TIMEOUT_MS });
  await page.click('button[type="submit"]');
  await page.waitForURL('**/home**', { timeout: SIGN_IN_TIMEOUT_MS });
}
