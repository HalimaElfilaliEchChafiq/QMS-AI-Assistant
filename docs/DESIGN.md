# Design brief: QualityPilot

## Personality
Precise, calm, accountable. The product shows its evidence (clause, page, quoted passage, the rule that produced a rating) and stays out of the way.

## Target user and top tasks
A plant quality engineer or quality manager at an automotive supplier, working on a 1080p laptop screen or a desk monitor, often between shop-floor walks.
1. Answer a requirement question with a citation they can show an auditor ("what does our procedure require for MSA?").
2. Build and maintain a PFMEA: rate failure modes, see Action Priority, export the customer's Excel form.
3. Prepare the internal audit programme and checklists; check a procedure against clauses before an audit.

## References and what we borrow
| Product | What we take |
|---|---|
| Linear | Quiet neutral chrome, one accent, keyboard-first navigation, command palette, dense lists with clear row hover and focus |
| Retool | Data-heavy tables and forms that look like tools, not marketing; inline editing in grids |
| Stripe Dashboard | Typographic hierarchy for numbers (tabular figures, units in muted text), restrained status pills |
| Grafana | Heat-map and time-series conventions: labelled axes, legends with units, colour reserved for meaning |
| An industrial MES (for example Siemens Opcenter screens) | Status language operators already know: red/amber/green only for priority and state, always paired with a letter or word |

## Layout principles
- App shell: a 232 px left sidebar (collapsible to icons), a 48 px top bar with breadcrumb and command palette trigger, content on a 12-column grid with 24 px gutters, max content width 1440 px for reading pages; grids and tables use the full width.
- Left-aligned content; no centred hero blocks inside the app. One primary action per view, top right of the page header.
- Density: 32 px table rows (28 px in the compact PFMEA grid), 36 px controls, 14 px body text. Whitespace separates groups; borders separate rows; shadows only on floating layers (popover, dialog, hover-card).
- Every list and table: sortable columns, a filter bar, an empty state with one action, skeleton rows while loading.

## Type
Inter (variable, SIL OFL 1.1) for the interface and JetBrains Mono (SIL OFL 1.1) for clause numbers, ratings, ids and code, both loaded with `next/font` (self-hosted, `font-display: swap`, size-adjusted fallback, so no layout shift). Both are loaded by `apps/web/lib/fonts.ts` (`--font-inter`, `--font-jetbrains-mono`) and mapped to Tailwind's `font-sans`, `font-heading` and `font-mono` in `theme.css`. Tabular numerals (`font-variant-numeric: tabular-nums`) on every metric and rating.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| display | 24 / 32 | 600 | Page title |
| title | 18 / 26 | 600 | Section title |
| heading | 15 / 22 | 600 | Card and panel headings |
| body | 14 / 22 | 400 | Default text |
| small | 13 / 20 | 400 | Table cells, secondary text |
| caption | 12 / 16 | 500 | Labels, column headers (sentence case, no all-caps) |
| mono | 13 / 20 | 450 | Clause numbers, S/O/D, ids |

## Colour
All raw colours live in `apps/web/styles/tokens.css`. The shadcn variables are aliases of the `--qp-*` tokens (`shadcn-ui.css`), and Tailwind exposes the status, Action Priority and heat-map colours (`bg-ap-high-bg text-ap-high`, `text-success`, `bg-seq-3`, ...). `scripts/check_colors.py` fails on hex values, colour functions and Tailwind palette utilities anywhere else (C.5). Status: shared primitives are clean; the page-level hits (106 lines) are the screens being redesigned, and the check joins CI when they reach zero.

- Neutral ramp: warm grey, `--qp-n0` to `--qp-n950`. Background `--qp-bg` (n25), surfaces white, borders `--qp-border`.
- One accent: `--qp-accent` #2550C4 (light) / #7A9CF0 (dark) for primary actions, links, focus and selection.
- Semantic: success, warning, danger, info, each with a subtle background.
- Action Priority: high, medium, low text and background pairs. AP is always shown as the letter H, M or L in a pill, so colour is never the only signal.
- Data visualisation: Okabe-Ito categorical hues (`--qp-viz-1..6`), with orange and sky blue darkened (#B07800, #3189C6) so every mark reaches 3:1 on a surface, and a single-hue sequential ramp (`--qp-seq-0..4`) for the clause-by-process coverage heat-map. Heat-map cells also show their value as text, so the ramp is never the only signal.

Contrast is verified by `python scripts/check_contrast.py` (output saved in `reports/contrast.txt`): 76 of 76 pairs pass across the light and dark themes. The 56 text pairs need 4.5:1; the lowest is warning on its subtle background, 5.23:1. The 20 non-text pairs (input borders, focus rings, chart marks, the darkest heat-map step against an empty cell) need 3:1; the lowest is `--qp-viz-4` on a light surface, 3.06:1.

## Spacing, radius, elevation, motion
- Spacing: 4 px base (`--qp-space-1` = 4 px up to `--qp-space-12` = 48 px).
- Radius: 4 px (pills, inputs inside grids), 6 px (controls), 8 px (panels, dialogs). No fully rounded cards.
- Elevation: flat surfaces with 1 px borders; `--qp-shadow-popover` only for popovers, menus, hover-cards and dialogs.
- Motion: 120 ms (hover, press), 180 ms (popover, row expand), 250 ms (dialog, panel). Easing `cubic-bezier(0.2, 0, 0, 1)`. Durations drop to 0 under `prefers-reduced-motion`. No entrance animations on page content.

## Icons
Lucide only, 16 px in tables and controls, 20 px in navigation, stroke width 1.75 everywhere.

## Copy
Plain verbs, sentence case, no exclamation marks. Buttons say what happens ("Generate PFMEA", "Export to Excel"). Errors say what happened and what to do ("The file is larger than 10 MB. Split it or export the relevant section."). Numbers carry units. The product never claims a rating or citation it did not compute or check.

## Review log
Each screen is captured at 1920x1080 and reviewed twice (C.3), then graded by an independent reviewer. Findings and fixes are logged here.

| Date | Screen | Reviewer | Score | Findings | Fixes |
|---|---|---|---|---|---|
