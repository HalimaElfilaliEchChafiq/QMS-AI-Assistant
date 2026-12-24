import { type Page, test as base, expect } from '@playwright/test';

/**
 * Demo accounts from packages/eval/src/demo-seed.ts (local only). The suite
 * runs against the demo seed: `pnpm --filter @kit/eval seed:demo`.
 */
export const USERS = {
  admin: 'maya.okafor@atlas-components.example', // admin, high clearance
  medium: 'tomas.reyes@atlas-components.example', // user, medium clearance
  low: 'lena.brandt@atlas-components.example', // user, low clearance
} as const;

export const DEMO_PASSWORD =
  process.env.DEMO_PASSWORD ?? 'QualityPilot-demo-2026';

/** Prefix of every record the suite creates, so teardown finds them. */
export const E2E_PREFIX = 'E2E';

/** Signing in on a cold server includes compiling the home page. */
const SIGN_IN_TIMEOUT_MS = 60_000;

/**
 * Signs in once the form has hydrated: a value typed before hydration is reset
 * by React, which leaves the email empty and the form never submits.
 */
export async function signIn(page: Page, email: string) {
  await page.goto('/auth/sign-in');
  await page.waitForLoadState('networkidle');
  const emailField = page.locator('input[name="email"]');
  const password = page.locator('input[name="password"]');
  await expect(async () => {
    await emailField.fill(email);
    await password.fill(DEMO_PASSWORD);
    await expect(emailField).toHaveValue(email, { timeout: 1000 });
  }).toPass({ timeout: SIGN_IN_TIMEOUT_MS });
  await page.click('button[type="submit"]');
  await page.waitForURL('**/home**', { timeout: SIGN_IN_TIMEOUT_MS });
}

/**
 * Every test fails on a browser console error or an uncaught page error
 * (CLAUDE.md B.4 Q3: no console errors or unhandled rejections). Tests that
 * expect a failed request pass `allowedConsoleErrors`.
 */
export const test = base.extend<{
  allowedConsoleErrors: RegExp[];
  consoleErrors: string[];
}>({
  allowedConsoleErrors: [[], { option: true }],
  consoleErrors: [
    async ({ page, allowedConsoleErrors }, use) => {
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        const text = message.text();
        if (!allowedConsoleErrors.some((pattern) => pattern.test(text)))
          errors.push(`console at ${page.url()}: ${text}`);
      });
      // The document that raised the error reports its own address and load
      // state: page.url() has already moved on when a navigation interrupts it.
      await page.exposeBinding(
        '__qpReportError',
        (_source, href: string, state: string, message: string) => {
          errors.push(`pageerror in ${href} (${state}): ${message}`);
        },
      );
      await page.addInitScript(() => {
        const report = (message: string) =>
          (
            window as unknown as {
              __qpReportError: (h: string, s: string, m: string) => void;
            }
          ).__qpReportError(location.href, document.readyState, message);
        window.addEventListener('error', (event) =>
          report(String(event.message)),
        );
        window.addEventListener('unhandledrejection', (event) =>
          report(`unhandled rejection: ${String(event.reason)}`),
        );
      });
      await use(errors);
      expect(errors, 'browser console errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
