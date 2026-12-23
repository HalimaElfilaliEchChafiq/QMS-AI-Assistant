# 0014. Front end: one token file, shared primitives, captures from a production build

Date: 2026-12-22. Status: accepted.

## Context
CLAUDE.md Part C asks for a product that looks designed rather than generated: a restrained palette with colour reserved for Action Priority and status, one icon set, no hard-coded colours outside the token files, every state designed, and an independent review of 1920x1080 captures until every key screen scores at least 8/10. The app started from MakerKit, whose screens use stock shadcn/ui styling, a demo dashboard and Radix icons next to Lucide.

Three questions had to be settled: where the visual decisions live, how screens share layout without each page restyling tables and filters, and how the captures for the review (and later the demo video) are produced so that they are repeatable.

## Options considered
Tokens:
1. Keep the shadcn variables and override them page by page. Fast, but colours drift and nothing stops a page from using a Tailwind palette class.
2. One token file (`apps/web/styles/tokens.css`, `--qp-*`), with the shadcn variables as aliases and Tailwind v4 `@theme` names for status, AP and heat-map colours, plus a guard script that fails on any colour outside it.

Shared layout:
1. Each page builds its own header, filters and table.
2. Shared primitives in the app (`components/quality/`: filter bar, panel, status and level pills, formatters) and in `@kit/ui` (page header, buttons), reused by every list and admin page.

Captures:
1. Manual screenshots.
2. A Playwright script against the dev server.
3. The same script against a production build (`next build` + `next start`).

## Decision
- Tokens option 2. `scripts/check_colors.py` runs in pre-commit and CI and reports zero hits; `scripts/check_contrast.py` checks 82 colour pairs in both themes for WCAG AA (`reports/contrast.txt`). Lucide is the only icon set; lint rejects Radix icon imports.
- Shared layout option 2. The filter bar, status-tone map (`statusToneClass`) and date formatter are used by the PFMEA, 8D, Documents, Users and Audit trail pages, so a change of rule is made once.
- Captures option 3. `apps/e2e/recording/screens.record.ts` signs in as a seeded demo user, asks the storyboard question, runs a document check and drafts insights with the local model, and writes the 16 key screens to `docs/screenshots/`. It runs on a production build because the Turbopack dev server logs hydration mismatches on the sidebar's Radix ids that the production build does not (`docs/AUDIT.md`, open issues). `NEXT_DIST_DIR=.next-prod` lets the production build sit next to a running dev server. The browser is the installed Microsoft Edge (`RECORD_CHANNEL=msedge`) because the Playwright Chromium download failed twice on this machine.

## Consequences
- The design review grades one build. Every round's scores and fixes are in `docs/DESIGN.md`, review log.
- A new colour needs a token, a contrast pair and, for status, an entry in the tone map; the guard makes skipping that impossible.
- Captures depend on the local model for three screens (chat, document check, insights), so their text changes between runs; the layout does not.
- Component workshop: Ladle 5.1.1 (MIT, checked on npm 2026-12-22) rather than Storybook, because it builds on Vite with the app's Tailwind v4 tokens and needs no framework adapter for Next.js. Stories live next to the components (`apps/web/components/**/*.stories.tsx`) and cover the shared primitives and record views in the states DESIGN.md lists ("Component workshop"). `apps/e2e/recording/workshop.record.ts` runs axe-core on every story and saves a snapshot to `docs/screenshots/workshop/` (`reports/workshop-a11y.md`). The workshop uses the system font: Inter is loaded by `next/font`, which does not run outside Next.js.
- Accessibility scans: `apps/e2e/recording/a11y.record.ts` runs axe-core (`@axe-core/playwright` 4.14.1, MPL-2.0, a dev-only tool that is not redistributed) on 15 screens of the production build (`reports/a11y.md`). Both scans are run by hand against a running build, not in CI yet, and count axe violations only, not its incomplete results (checks it could not decide). Component tests in Vitest fail on this Windows machine (`react/jsx-runtime` resolution), so logic-heavy parts are pure functions with unit tests.
