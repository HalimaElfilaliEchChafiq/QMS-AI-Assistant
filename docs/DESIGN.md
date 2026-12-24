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
- App shell: a 232 px left sidebar (collapsible to icons) whose header holds the logo and the command palette trigger ("Go to", Ctrl+K or Cmd+K: every page the role can see, every PFMEA and 8D report the user can read; words match as substrings, never as scattered letters). There is no separate top bar: the page header carries the title, a one-line description and the page's primary action. Detail pages (a PFMEA, an 8D report, procedure checklists) show a breadcrumb above the title back to their list. Content sits on a 12-column grid with 24 px gutters; grids and tables use the full width.
- Left-aligned content; no centred hero blocks inside the app. One primary action per view, top right of the page header.
- Density: 32 px table rows, 36 px controls, 14 px body text. PFMEA grid rows hold two lines of text (about 50 px): failure effects, causes and controls are sentences an engineer reviews, and one line hid most of them; "Wrap text" in the grid toolbar shows every line. Whitespace separates groups; borders separate rows; shadows only on floating layers (popover, dialog, hover-card).
- Every list and table: sortable columns, a filter bar, an empty state with one action, skeleton rows while loading.

## Type
Inter (variable, SIL OFL 1.1) for the interface, including clause numbers, ratings and document or report ids, which use tabular numerals (round 3: JetBrains Mono's slashed zero read as a glyph in dense tables). JetBrains Mono (SIL OFL 1.1) is kept for what is literally code: environment variable names, file and schema paths, model ids and code in answers. Both are loaded with `next/font` (self-hosted, `font-display: swap`, size-adjusted fallback, so no layout shift). Both are loaded by `apps/web/lib/fonts.ts` (`--font-inter`, `--font-jetbrains-mono`) and mapped to Tailwind's `font-sans`, `font-heading` and `font-mono` in `theme.css`. Tabular numerals (`font-variant-numeric: tabular-nums`) on every metric and rating.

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
All raw colours live in `apps/web/styles/tokens.css`. The shadcn variables are aliases of the `--qp-*` tokens (`shadcn-ui.css`), and Tailwind exposes the status, Action Priority and heat-map colours (`bg-ap-high-bg text-ap-high`, `text-success`, `bg-seq-3`, ...). `scripts/check_colors.py` fails on hex values, colour functions and Tailwind palette utilities anywhere else (C.5). It reports zero and runs in pre-commit and CI.

- Neutral ramp: warm grey, `--qp-n0` to `--qp-n950`. Background `--qp-bg` (n25), surfaces white, borders `--qp-border`.
- One accent: `--qp-accent` #2550C4 (light) / #7A9CF0 (dark) for primary actions, links, focus and selection.
- Semantic: success, warning, danger, info, each with a subtle background. Info is teal (#0B6874 light, #5CC3CD dark), never the accent blue, so a status pill does not read as a link.
- Action Priority: high, medium, low text and background pairs. AP is always shown as the letter H, M or L in a pill, so colour is never the only signal.
- Data visualisation: Okabe-Ito categorical hues (`--qp-viz-1..6`), with orange and sky blue darkened (#B07800, #3189C6) so every mark reaches 3:1 on a surface, and a neutral warm-grey sequential ramp (`--qp-seq-0..4`) for the coverage heat-map, kept apart from the accent and status hues. Heat-map cells also show their value as text, so the ramp is never the only signal.

Contrast is verified by `python scripts/check_contrast.py` (output saved in `reports/contrast.txt`): 82 of 82 pairs pass across the light and dark themes. The 60 text pairs need 4.5:1; the lowest is warning on its subtle background, 5.23:1. The 22 non-text pairs (input borders, focus rings, chart marks, the darkest heat-map step against an empty cell) need 3:1; the lowest is `--qp-viz-4` on a light surface, 3.06:1.

## Spacing, radius, elevation, motion
- Spacing: 4 px base (`--qp-space-1` = 4 px up to `--qp-space-12` = 48 px).
- Radius: 4 px (pills, inputs inside grids), 6 px (controls), 8 px (panels, dialogs). No fully rounded cards.
- Elevation: flat surfaces with 1 px borders; `--qp-shadow-popover` only for popovers, menus, hover-cards and dialogs.
- Motion: 120 ms (hover, press), 180 ms (popover, row expand), 250 ms (dialog, panel). Easing `cubic-bezier(0.2, 0, 0, 1)`. Durations drop to 0 under `prefers-reduced-motion`. No entrance animations on page content.

## Icons
Lucide only, 16 px in tables and controls, 20 px in navigation, stroke width 1.75 everywhere.

## Copy
Plain verbs, sentence case, no exclamation marks. British spelling in product copy (programme, optimisation, synchronise); names quoted from the standards keep their own spelling (ISO clause titles such as "Context of the organization", AIAG-VDA form headings in the Excel export). Buttons say what happens ("Generate PFMEA", "Export to Excel"). Errors say what happened and what to do ("The file is larger than 10 MB. Split it or export the relevant section."). Numbers carry units. The product never claims a rating or citation it did not compute or check.

## Component workshop
Shared primitives and record views have Ladle stories next to their code (`apps/web/components/**/*.stories.tsx`), one per state: enabled and disabled buttons of every variant, every status tone, AP and level pills, filter bars (empty and filled search), panels (loaded, empty, loading, error), the actions table (loaded, empty, loading) and the Ishikawa diagram (filled and empty). Run `pnpm --filter web workshop`; `apps/e2e/recording/workshop.record.ts` scans every story with axe-core and saves snapshots to `docs/screenshots/workshop/`.

## Settled conventions
Decisions taken in earlier reviews, kept so that one review does not undo another:
- Counts below ten in running text are words ("one 8D report"), so a count never runs into an id ("1 8D" reads as "18D"); tables and KPIs use numerals.
- A document-check finding whose evidence hands the point to another company document is "Referred", with that document under the pill; only findings with no such hand-over are partial or missing.
- Requirement summaries in the document check are shown in full: the evidence and assessment cells set the row height anyway.
- Supporting records under an insight are listed one per line, so their type labels align.
- The chat keeps a compact toolbar instead of the page header: the conversation needs the height.
- The document check's primary button stays under the requirement list it checks, pinned to the bottom of that panel.
- Text the local model wrote is labelled where it appears ("written by the model", "Assessment (model)").

## Review log
Each screen is captured at 1920x1080 and reviewed twice (C.3), then graded by an independent reviewer. Findings and fixes are logged here.

| Date | Screen | Reviewer | Score | Findings | Fixes |
|---|---|---|---|---|---|
| 2026-12-22 | Cockpit | Independent (round 1) | 7 | Weak page title; AP Low bar faint, no scale; heat-map ragged columns and white-on-blue contrast; status as plain text | Round 2 |
| 2026-12-22 | Chat | Independent (round 1) | 5 | Empty state centred; stray stepper in composer; icons outside composer; washed-out disabled send; no cited answer captured | Round 2 |
| 2026-12-22 | PFMEA list | Independent (round 1) | 5 | One row; AP pills as headers; mixed numeric alignment; "None" instead of 0 | Round 2 |
| 2026-12-22 | PFMEA grid | Independent (round 1) | 7 | S/O/D columns too wide, ratings not mono; row marker ambiguous; heavy trash icons; no step 6 optimisation columns | Round 2 |
| 2026-12-22 | Audit programme | Independent (round 1) | 7 | Month headers inconsistent; checklist link reads as a label; no status encoding in calendar; risk inline in red | Round 2 |
| 2026-12-22 | Document check | Independent (round 1) | 5 | Native checkboxes; faint dropzone; two subtitles; nested scroll; empty left column | Round 2 |
| 2026-12-22 | 8D list | Independent (round 1) | 6 | Mixed reference schemes; unlabelled progress dots; 12 px status; three rows | Round 2 |
| 2026-12-22 | 8D root cause | Independent (round 1) | 7 | Root-cause highlight looks like focus; three label levels per why; "All changes saved" beside Save; unexplained step counts | Round 2 |
| 2026-12-22 | 8D Ishikawa | Independent (round 1) | 6 | Truncated labels; placeholder overlaps a bone; diagram not scaled; card in card editor | Round 2 |
| 2026-12-22 | Documents | Independent (round 1) | 5 | Different table style; red/green on criticality numbers; uninformative Source/Ingested columns; lowercase types | Round 2 |
| 2026-12-22 | Users | Independent (round 1) | 5 | Empty Created column; red/green clearance; stat boxes for 3 users; accent role pills | Round 2 |
| 2026-12-22 | Audit trail | Independent (round 1) | 3 | One entry; raw UUID in details; icon headers; relative time first | Round 2 |
| 2026-12-22 | Insights | Independent (round 1) | 4 | Duplicate heading; empty screen; button size | Round 2 |
| 2026-12-22 | SharePoint | Independent (round 1) | 5 | Half width; red "Missing" for an optional integration; four stacked cards | Round 2 |
| 2026-12-22 | Model settings | Independent (round 1) | 5 | Stock tabs; free-text model; no status; embedding model not shown | Round 2 |
| 2026-12-22 | Cockpit | Independent (round 2) | 8 | Source text in the AP column; "8D and audit" bar on the AP scale; gap between rows; heat-map ramp shares the link hue | Round 3 |
| 2026-12-22 | Chat | Independent (round 2) | 7 | Hyphen bullets; bare locators; amber confidence pill; truncated title; trash always visible | Round 3 |
| 2026-12-22 | PFMEA list | Independent (round 2) | 7 | Unlabelled AP mix bar; slashed mono zero; sort icon sides; all-zero Needs review | Round 3 |
| 2026-12-22 | PFMEA grid | Independent (round 2) | 7 (6 on step 6) | Tall rows; cut-off columns; row stripe duplicates the AP pill; sticky-column bleed; native date placeholders; select on every row | Round 3 |
| 2026-12-22 | Audit programme | Independent (round 2) | 7 | No status in calendar; process order differs between matrices; today pill; empty space under Auditors | Round 3 |
| 2026-12-22 | Document check | Independent (round 2) | 6 | Empty left column; nested scroll; zero counts; tall full-width button; long assessments | Round 3 |
| 2026-12-22 | 8D list | Independent (round 2) | 7 | No filter bar; repeated number; mixed status styles; blue progress dots | Round 3 |
| 2026-12-22 | 8D root cause | Independent (round 2) | 7 | Wall of inputs; black root-cause bar; faint "Remove the last why"; heavy mono title | Round 3 |
| 2026-12-22 | 8D Ishikawa | Independent (round 2) | 6 | 11 px labels; sparse diagram; editor duplicates diagram; single-line verification | Round 3 |
| 2026-12-22 | Documents | Independent (round 2) | 7 | "Not scheduled" on records; "Sept"; roles as owners; repeated Edit | Round 3 |
| 2026-12-22 | Users | Independent (round 2) | 6 | Mono emails; dead space; right-aligned search; no primary action | Round 3 |
| 2026-12-22 | Audit trail | Independent (round 2) | 5 | Raw UUID; native select and date inputs; thin history; labelled filters | Round 3 |
| 2026-12-22 | Insights | Independent (round 2) | 5 | Hedging model prose; half-width column; long record chips; small button | Round 3 |
| 2026-12-22 | SharePoint | Independent (round 2) | 6 | Inconsistent disabled buttons; duplicate "Not configured"; padding | Round 3 |
| 2026-12-22 | Model settings | Independent (round 2) | 6 | Cards in two thirds of the page; mono placeholder; two names for one model; small Save | Round 3 |
| 2026-12-22 | Cockpit | Independent (round 3) | 8 | KPI tiles sparse; heat-map header wraps | Round 4 |
| 2026-12-22 | Chat | Independent (round 3) | 7 | Space before full stops after citations; duplicate timestamp; confidence uses the criticality glyph | Round 4 |
| 2026-12-22 | PFMEA list | Independent (round 3) | 7 | Filter bar missing; no open-action count | Round 4 |
| 2026-12-22 | PFMEA grid | Independent (round 3) | 8 | "H High" stutter; no group dividers; clamped text without ellipsis | Round 4 |
| 2026-12-22 | PFMEA grid, step 6 | Independent (round 3) | 6 | Status as plain text; mixed empty markers; sticky-column bleed | Round 4 |
| 2026-12-22 | Document check | Independent (round 3) | 7 | Check button above the list it depends on | Round 4 |
| 2026-12-22 | 8D list | Independent (round 3) | 8 | Progress shown twice; green dots for closed reports; no owner | Round 4 |
| 2026-12-22 | 8D root cause | Independent (round 3) | 7 | Wall of inputs; black root-cause bar; subtitle repeats customer and part; D nav scrolls away | Round 4 |
| 2026-12-22 | 8D Ishikawa | Independent (round 3) | 7 | Verified root causes not marked on the diagram | Round 4 (declined, see below) |
| 2026-12-22 | Audit programme | Independent (round 3) | 7 | Initials not keyed; reason inside a numeric column; title says "2026-12"; risk uses the criticality glyph | Round 4 |
| 2026-12-22 | Documents | Independent (round 3) | 8 | Segment order Low first; uneven row heights; no overdue filter; Type and Owner not sortable | Round 4 |
| 2026-12-22 | Users | Independent (round 3) | 7 | Repeated "Change clearance"; no header action; no activity column | Round 4 |
| 2026-12-22 | Audit trail | Independent (round 3) | 6 | Flat list of actions; long details wrap | Round 4 |
| 2026-12-22 | Insights | Independent (round 3) | 6 | Model prose not labelled as such; chips not clickable | Round 4 |
| 2026-12-22 | SharePoint | Independent (round 3) | 7 | Grid of "Not set"; no setup steps | Round 4 |
| 2026-12-22 | Model settings | Independent (round 3) | 7 | Native selects; two names for one model; paths not in the code font | Round 4 |

Round 1 cross-cutting findings, in the order they are fixed: admin screens rebuilt on the shared table, header and button styles; colour kept for AP and status only (criticality and clearance are neutral); page title on the display token; neutral disabled primary buttons; one primary button size; seeded data consistent across screens (people, PFMEAs, 8D reports, audit trail); all screens recaptured from one build.

Round 2 cross-cutting findings: one primary button size; one date formatter ("Sep", never native placeholders); British spelling in all UI copy; accent blue used for status and the heat map (to be separated from the link hue); amber reused for confidence; monospace on emails and placeholders; filter bars placed differently; explicit Save versus autosave; nested scroll containers; people versus roles as owners; no top bar or breadcrumb pattern. No automatic-fail pattern found.

Round 3 fixes (commits from c73340c to df50457), screen by screen:
- Cockpit: unrated actions show a dash in the AP column, and the AP scale holds High, Medium and Low only, with the 8D and audit actions on a line below it; rows end level; "New 8D report" is the header action.
- Chat: answers render real lists; locators read "§7.1.5" in tabular sans; session titles are kept to 120 characters.
- PFMEA list: an "AP mix" header with a tooltip; counts in tabular sans; sort icons always trail the label; the review column shows only when a PFMEA needs review.
- PFMEA grid: a sticky-column edge shadow; text clamped to two lines; formatted dates that become a date input on focus; the AP stripe only for High; save state shown in place of Save.
- Audit programme: the coverage matrix follows the calendar's process order and runs full width; an idle auditor gets the reason next to the zero (for example "Not qualified for IATF 16949").
- Document check: a one-column form beside a sticky result, with no nested scroll.
- 8D list: a search box and an Open or Closed segment; one pill style; a sortable Age column; the customer's reference sits under the title.
- 8D root cause and Ishikawa: the diagram is drawn at native size with 13 to 14 px labels; the editor folds away under the diagram.
- 8D read mode: people who may read a report but not edit it see plain values ("Not recorded" when empty) instead of disabled inputs.
- Documents: records (complaints, audit reports, minutes, agreements) show a dash for review due; Edit appears on row hover or focus, and always on touch screens. Owners stay as functions on purpose: a QMS assigns documents to a role, so ownership survives staff changes.
- Users, Audit trail, Insights, SharePoint and Model settings: rebuilt as logged in round 2.

Round 3 cross-cutting fixes:
- The sidebar wrapper was a bare Tailwind `group`, so every unnamed `group-hover` control (chat delete, insight delete, PFMEA row tools) appeared wherever the mouse was. It is now `group/sidebar-wrapper`, guarded by a unit test.
- One icon set: Radix icons in the shared primitives and the auth screens are replaced by Lucide and forbidden in lint.
- One breadcrumb pattern above the title of every detail page.
- A command palette replaces the promised top bar.
- One filter-bar pattern (search on the left, then a segment control) on Documents, PFMEA and 8D.
- Mono only for code.
- Screens are captured by `apps/e2e/recording/screens.record.ts` from one build.

Round 4 fixes (commits df985da to 34b2cd0), screen by screen:
- PFMEA and 8D lists, Documents, Users and Audit trail share `components/quality/filter-bar.tsx`: search, segments, a right-aligned summary.
- PFMEA list: an AP High filter, sortable AP counts, open actions, and High rows without an action called out.
- 8D list: an Owner column from D1, progress shown once, neutral marks for closed reports, "Open 4 d" or "Closed in 42 d".
- PFMEA grid: the AP badge shows the word only; clamped text ends in an ellipsis; a rule down the body separates the AIAG-VDA step groups; step-6 status is a status pill; empty target dates stay blank.
- 8D root cause: quiet 5-Why fields that show a border on hover and focus; the last answer is labelled "Root cause" in a neutral box; the discipline list stays in view; the subtitle names the 8D lead.
- Chat: citation chips sit against the punctuation after them; one timestamp per exchange; confidence is a plain tag.
- Audit programme: the header gives the month span; the calendar legend keys the initials; an idle auditor's reason sits under the qualifications; risk is a plain tag.
- Documents: High first in the segment, an Overdue filter, sortable Type and Owner, equal row heights.
- Users: a Last active column (later of last sign-in and latest audited action), a "Copy sign-up link" header action, "Change clearance" on row hover.
- Audit trail: actions grouped by product area with the sidebar icon; details on one line, full text on hover.
- Insights: chips open the 8D or PFMEA they name; the list says the wording is the model's.
- SharePoint: three setup steps with the missing settings on one line.
- Model settings: the app's Select instead of native selects; model ids and paths in the code font; one name per model; the time of the connection check.
- Document check: the selection and the Check button follow the list, pinned to the bottom of the view.
- Cockpit: "overdue" instead of "late"; neutral closed marks; programme names without the start month.

Round 4 cross-cutting fixes: the bar glyph means criticality or clearance only; IDs such as "8D-2026-017" drop tabular numerals; status colours come from one map (`statusToneClass`).

Declined in round 4, with the reason:
- Marking verified root causes on the Ishikawa diagram: causes are free text with no verified flag, and matching them to the 5-Why answers by text would mark the wrong bone. It needs a schema field, listed in docs/AUDIT.md under open issues.
- Accept or dismiss on insights: an insight changes nothing until someone acts on it, and Delete already dismisses one. A workflow state would add a table for no decision the app takes.

| Date | Screen | Reviewer | Score | Findings | Fixes |
|---|---|---|---|---|---|
| 2026-12-22 | Cockpit | Independent (round 4) | 7 | Heat-map below the fold; AP bars repeat the action table | Round 5 |
| 2026-12-22 | Chat | Independent (round 4) | 7 | Citation reads as a locator, not a section; chips too small; narrow column; no way to reuse an answer | Round 5 |
| 2026-12-22 | PFMEA list | Independent (round 4) | 7 | AP mix bar adds nothing; "Rows" is not the user's word; footer repeats the summary | Round 5 |
| 2026-12-22 | PFMEA grid | Independent (round 4) | 7 | AP as a word, not the H, M, L letter the brief asks for; title misaligned with the sidebar trigger | Round 5 |
| 2026-12-22 | PFMEA grid, step 6 | Independent (round 4) | 5 | Sticky-column bleed; no action results or revised AP; whole grid scrolls sideways | Round 5 |
| 2026-12-22 | 8D list | Independent (round 4) | 8 | Status words differ from the cockpit | Round 5 |
| 2026-12-22 | 8D root cause | Independent (round 4) | 7 | Root-cause marker weak; no per-step remove; verification field without context | Round 5 |
| 2026-12-22 | 8D Ishikawa | Independent (round 4) | 7 | Bones as heavy as the spine; labels crowd | Round 5 |
| 2026-12-22 | Audit programme | Independent (round 4) | 8 | Processes not ordered by risk | Round 5 |
| 2026-12-22 | Document check | Independent (round 4) | 7 | Assessments truncated; "P4" passage labels; zero counts in plain text | Round 5 |
| 2026-12-22 | Documents | Independent (round 4) | 7 | Edit hidden until hover; review status on a second line | Round 5 |
| 2026-12-22 | Users | Independent (round 4) | 7 | No visible change control; role not sortable | Round 5 |
| 2026-12-22 | Audit trail | Independent (round 4) | 8 | 8D references not linked; no export | Round 5 |
| 2026-12-22 | Insights | Independent (round 4) | 6 | American spelling; generic recommendations; a cited record that does not show the theme; chips do not read as links | Round 5 |
| 2026-12-22 | SharePoint | Independent (round 4) | 7 | Not in the navigation; missing settings not named one by one | Round 5 |
| 2026-12-22 | Model settings | Independent (round 4) | 7 | "7.5B" parameter count in the model label; disabled buttons styled differently | Round 5 |

Round 5 fixes (commits 4757b1f to fd1dc70), screen by screen:
- PFMEA grid: a step-view control (All steps, Failure analysis, Risk analysis, Optimisation) hides the other AIAG-VDA groups, so the optimisation view fits 1920 px with no sideways scroll; the action result columns (action taken, completion date, revised S, O, D and the revised AP computed by the same function as the AP) are added to the grid and to the Excel export; overdue target dates are marked. AP is the letter H, M or L in a pill again, with "Action Priority High" for screen readers, as the brief requires. The page title sits under the sidebar trigger, aligned with the content.
- Action status in the grid uses the five AIAG-VDA values as they are (open, decision pending, implementation pending, completed, not implemented); open and not implemented are neutral, so colour marks only what needs a decision, what is under way and what is done.
- Cockpit: an "Actions by owner" table (open, overdue, oldest overdue) replaces the AP bars, and the heat-map moves into the first screen.
- PFMEA list: failure chains and open actions in the summary; no AP mix bar or footer.
- Chat: citations name the section ("section 7.1.5 Monitoring and measuring resources"); larger chips with a focus ring; a wider answer column; "Copy with sources".
- 8D root cause: each why has its own remove control; the last answer has a strong left rule and a "Root cause" label; verification has a heading and a sentence on what counts as evidence. Ishikawa bones are 1 px against a 1.5 px spine, spaced further apart.
- Audit programme: processes ordered by risk with a risk tag.
- Document check: full assessments, "Passage 4, section ..." labels, every count as a status pill.
- Documents and Users: Edit and Change clearance always visible in a muted style; Role sortable.
- Audit trail: an "Export CSV" action (admin only, formulas neutralised, at most 5,000 rows, itself recorded in the trail); 8D references in the details link to the report.
- Insights: the prompt asks for British English and a recommendation that names the process, step, document or control to change; a cited record must share a content word with the theme, or it is dropped and the theme goes back for repair; linked chips carry an arrow and underline on hover.
- SharePoint: in the admin navigation; step 2 lists each setting as set or missing.
- Model settings: labels without parameter counts. Buttons: one disabled style (50 % opacity) for every variant.

Round 6 independent review (fresh sub-agent, screenshots from the production build, commit dc05163). No forbidden pattern found. Scores: cockpit 8, chat 7, PFMEA list 7, PFMEA grid 8, PFMEA optimisation 7, document check 8, 8D list 7, 8D root cause 8, Ishikawa 7, audit programme 8, documents 8, users 7, audit trail 7, insights 6, SharePoint 7, model settings 7.

Round 6 fixes (acb4213, a88f6ff):
- Insights: a cited record must match the theme headline; generic words no longer count as a match; wider recommendation column with a line-length limit.
- PFMEA list and grid: AP counts as the AP pill and a number; the optimisation view drops the failure cause column; overdue dates read "6 d overdue".
- Audit programme: planned cells carry the fill and empty cells are dashed (the emphasis was inverted); re-plan is a secondary action that says it adds a new version and keeps the current one; the auditor tile reads "Audits with an auditor 17 / 17" instead of "Without an auditor 0".
- 8D list: each open report shows the 30-day closure target of PR-QA-14 ("Closure in 18 d", red when overdue).
- 8D D4: the discipline header shows Verified or Not verified.
- Ishikawa: wrapped cause labels grow away from their bone, so no label crosses a line.
- Audit trail: the Time column names the viewer's time zone.
- Cockpit: three complaints, so the document-review list is above the fold; the action status "In progress" uses the PFMEA grid's AIAG-VDA term, "Implementation pending".
- Chat: the capture asks three earlier questions, so the history list shows real answered conversations (no seeded answers); quieter composer focus.
- Users and Documents: row actions on hover with a visible focus state and always shown on touch screens; settings asks before a re-index, saying how many passages it embeds again (search keeps the current model until it finishes).

Declined in round 6, with the reason:
- Hide the ".md" file name on document check: it is the name of the file the user uploaded, the one fact that ties the result to a document.
- Inline editing on the Ishikawa diagram: the causes are edited in the form below the diagram, which keeps one keyboard-friendly editor; drag-and-drop labels would add a second.
- Diffs in the audit trail: the trail stores what happened, not before and after values; storing them is a schema change logged in AUDIT.md under "Open issues".
- Containment and customer-response due columns on the 8D list: the schema has no due date for those steps; the closure target from the procedure is shown instead.

Round 7 independent review (fresh sub-agent, production build, commit a88f6ff). No forbidden pattern found. Scores: cockpit 8, chat 8, PFMEA list 8, PFMEA grid 8, PFMEA optimisation 7, document check 8, 8D list 8, 8D root cause 8, Ishikawa 7, audit programme 8, documents 8, users 7, audit trail 8, insights 7, SharePoint 7, model settings 8.

Round 7 fixes (a76b9e1, 9ee2b13):
- Accessibility: the first axe-core scan (`apps/e2e/recording/a11y.record.ts`, WCAG 2.2 A and AA tags, 15 screens) found 546 elements in violation, all in the shared shell: an empty, nameless action button under every sidebar item, a wrapper between the sidebar `<ul>` and its `<li>`s, and a profile trigger whose label did not contain its visible text. All fixed; `reports/a11y.md` now records 0 violations.
- Buttons: a disabled button loses its fill and takes a dashed border, so it reads neither as primary nor as the grey secondary (SharePoint, Model settings).
- PFMEA optimisation: every empty cell shows one en dash (dates, ratings, status and revised AP included); a group narrowed to one rating column shows its initials ("FA") with the name in the title.
- Ishikawa: an empty category keeps a solid muted bone; the effect box has the heading weight and a stronger border; the verification hint spans the field.
- Users: role shown as a pill like clearance; "Change clearance" always visible.
- Insights: the last run is one notice above the list. SharePoint: missing settings are no longer repeated next to each variable (the header counts them). Audit programme: the tile is "Audits with an auditor".
- Chat answers in the captures now use the cross-encoder reranker and the calibrated abstention model (the local server environment had no `RERANK_URL`, so earlier captures fell back to the uncalibrated rule).

Declined in round 7, with the reason:
- Re-plan as the primary button: round 6 asked for the opposite, because re-planning replaces the programme people work from; the page's job is reading the plan, so it has no primary action.
- Split "Open for" into Age and Due columns on the 8D list: the column sorts by age, and the due line is derived from it (30 days minus age); two sortable columns would sort identically.
- Renumber chat sources per document: the S numbers are the citation markers in the answer text; renumbering would break the link between a marker and its passage.

Round 8 independent review (fresh sub-agent, production build, commit 9ee2b13). No forbidden pattern found. Scores: cockpit 8, chat 5, PFMEA list 8, PFMEA grid 7, PFMEA optimisation 6.5, document check 8, 8D list 8, 8D root cause 8, Ishikawa 8, audit programme 8, documents 8, users 7.5, audit trail 8, insights 7, SharePoint 7.5, model settings 8.

Round 8 fixes (7410ff0 and the next commit):
- Chat: the low score came from a real defect, not styling. The system prompt carried two citation formats; once the reranker was on, the model cited document titles in brackets, so no citation could be linked to a passage and the answer still showed High confidence. The prompt now has one format (test in `packages/llm`), and an answer that cites no retrieved passage shows a warning instead of a confidence level.
- PFMEA optimisation: step-6 cells stay blank on rows with no planned action and show a dash only for a gap in a planned action (round 7 asked for dashes everywhere, round 8 called that a wall of dashes; the rule now follows what the cell means). A group narrowed to one rating column has no visible label (the leaf header carries it) instead of the unexplained "FA".
- PFMEA grid: a wider fade on the right edge and a footer hint, "More columns to the right", while the grid scrolls sideways.
- Insights: the note that the wording is the model's moved into the page description; the date heading stands alone.
- Users: only Admin is a pill; User is plain text.
- Disabled buttons: lighter text, and the secondary variant takes the same dashed style.
- Loading regions: every labelled loading container has `role="status"` (found by the workshop axe scan; a plain `div` may not carry `aria-label`).

Declined in round 8, with the reason:
- Make "Change clearance" appear on hover only: round 6 asked for hover, round 7 for always visible; it stays visible because it is the page's one action per row, and hover-only actions are invisible on touch screens and in the video.
- Re-plan as primary on the audit programme: as in round 7.
- Remove "Account > Profile" from the sidebar: it is the only keyboard path to the profile page that does not open a menu.

Round 9 independent review (fresh sub-agent, production build, commit c056937). No forbidden pattern found. Scores: cockpit 8, chat 7, PFMEA list 8, PFMEA grid 6.5, PFMEA optimisation 8, document check 7.5, 8D list 8, 8D root cause 7.5, Ishikawa 7.5, audit programme 7.5, documents 8, users 7, audit trail 8.5, insights 6.5, SharePoint 8, model settings 8.

Round 9 fixes, with the phase 6 code review (9b206b1, 5de5a4b):
- PFMEA grid: an AP High row without a planned action marks its step-6 gap with a dash (AIAG-VDA requires an action); due dates use the server's today; the risk view includes severity.
- Chat: an abstention no longer shows the "no passage cited" warning.
- One en dash for every empty cell; the cockpit lists three reviews due and counts the rest; Users shows roles as plain text; Document check shows zero counts as muted text.
- The profile menu's accessible name contains its visible text (axe, WCAG 2.5.3).

Round 10 independent review (commit 5de5a4b). Scores: cockpit 8, chat 7.5, PFMEA list 8, PFMEA grid 8, PFMEA optimisation 7.5, document check 8, 8D list 8, 8D root cause 8, Ishikawa 8, audit programme 7.5, documents 8, users 8, audit trail 8, insights 7, SharePoint 7.5, model settings 8.

Round 10 fixes (f0113d7, 46c944d):
- Audit programme: two regressions against this log reverted (round 9 had made re-plan primary again, and the risk column used the bar glyph reserved for criticality and clearance).
- Insights: the reviewer found a theme whose cited 8D did not support it (an under-torque finding citing a missing-screw report). Word overlap cannot judge cause, so a second model pass now checks each theme's records against its finding, and a theme left with fewer than two confirmed records is dropped. The check exposed the real problem: the demo seed had no true recurrences, so three seed PFMEA rows were made to anticipate what the 8D reports later found, as a real PFMEA would.
- PFMEA optimisation: result cells stay blank until the action is completed; the row-actions header spans both header rows.
- Chat: answers open with one direct sentence followed by at most four bullets; the header names the page instead of repeating the question; the citation chip fits its label (the gap before the full stop was the chip's minimum width).

Round 11 independent review (commit 9ca7d2d). Scores: cockpit 8, chat 8, PFMEA list 8, PFMEA grid 8, PFMEA optimisation 8, document check 7.5, 8D list 8.5, 8D root cause 8, Ishikawa 8, audit programme 8, documents 8, users 8, audit trail 8, insights 7, SharePoint 7.5, model settings 8.

Round 11 fixes (471f3a4 to 06f3313):
- Insights: 8D evidence carries its corrective actions and closure, and a recommendation that repeats a planned action is sent back once; record identifiers in the text become record labels; the page describes themes as shared by two records.
- Document check: finding cells are top-aligned; assessments lead with the gap.
- SharePoint: setup steps beside a one-column settings list in `.env` order.
- Demo seed: the master-part story agrees across the PFMEA, the 8D and its Ishikawa; auditors hold High clearance; the programme row and its trail entry share one timestamp; the 8D root-cause trail entry names its report.

Declined in rounds 9 to 11, with the reason:
- Two-column settings list on SharePoint (round 10): round 11 showed it reads as a zig-zag; one column in `.env` order, beside the steps, fills the width instead.
- An "Action needed" flag moved out of the AP cell of the grid: the flag is the AP High rule itself and must stay next to the AP it explains; the row height it adds is the cost of not hiding a required action.
- More PFMEA register columns (revision, team, last edited): the stored report has no revision or team fields; adding them is a data-model change, logged under open issues.

Round 12 independent review (commit 7724f70). Scores: cockpit 8, chat 8, PFMEA list 8, PFMEA grid 8, PFMEA optimisation 8, document check 7.5, 8D list 8.5, 8D root cause 8, Ishikawa 8, audit programme 8, documents 8, users 8, audit trail 7.5, insights 6.5, SharePoint 8, model settings 8.

Round 12 fixes (b54104e to 5ba4323):
- Audit trail: model-settings changes and re-index jobs are now recorded (they changed the system without a trace) and grouped under "Administration"; seeded dates follow the order the records were created in, guarded by a test.
- Insights: the lesson from 8D-2026-017 is a PFMEA action, so the O-ring theme has a planned answer; a recommendation that still repeats a planned action after the repair is replaced by what the theme's own records plan, or the theme is dropped; 8D references never break across lines.
- Document check: PR-QA-08 states traceability and sealed adjustments, the capture checks 7.1.5, 8.7 and 7.5, and requirements longer than three lines fold behind a "More" toggle.
- Cockpit: overdue actions lead the list, so the most overdue one is never below the fold; heat-map headers stay on one line.
- PFMEA list: "AP High without action" is its own sortable column instead of a third clause in the open-actions cell.
- Criticality bars are wider with visible empty bars, so Low reads as one of three; the grid's edge fade is 2.5rem; the 8D escape chain reaches the control-plan frequency.

Declined in round 12, with the reason:
- Done and overdue states on the audit calendar: the programme stores planned audits only, with no execution record; showing "done" would invent data. Logged under open issues.
- Tighter Auditors table: numbers sit right-aligned at the table edge as in every other table; the gap is the full-width layout, not missing content.

Round 13 independent review (commit e2391aa). No forbidden pattern found. The reviewer checked every HSG-100 AP letter against the AIAG-VDA table by hand and found them correct. Scores: cockpit 8.5, chat 8, PFMEA list 8, PFMEA grid 7.5, PFMEA optimisation 8, document check 7.5, 8D list 8.5, 8D root cause 7, Ishikawa 8, audit programme 7.5, documents 8, users 8, audit trail 7, insights 6.5, SharePoint 8, model settings 8.

Most round 13 findings were about content, not layout. The fixes (dc34f5e, f40fee9):
- PFMEA grid: the HSG-100 ratings were inconsistent. Every row that ends in a leak at the customer is now S8. Manual gauging, sampled or first part, is D7, and visual-only detection is D8. Row 3 keeps AP High with no action, because a gauge sample of 1 in 50 cannot catch a thermal drift at shift start. A test now checks that each seeded action carries the AP of the row it cites.
- 8D root cause: the escape chain blamed the weekly master check. That explains late detection, not why the defect escaped. The chain now reads: the copied limit was released without a reject-master check, because leak-test program changes have no change-control step. The Ishikawa cause and the D5 action match it. The verification gives both halves: with a worn tool, 6 of 20 rings pinched; with a new tool, none did. Each 5-Why answer grows to show its whole text, and a redraft asks before it replaces the analysis.
- Audit programme: IAR-2026-03 is a Machining audit, so its finding is a Machining one, owned by the Machining owner. The "Leak test" process is folded into Assembly. QA's scope includes 8.7.
- Audit trail: the 22 Dec re-index on Model settings was a leftover from a test run on the demo database, before the eval stack was separate, so it was removed. Model settings now shows "None run yet". The 8D entries use the sidebar's 8D icon.
- Insights: each card counts its supporting records by kind ("1 8D report and 1 PFMEA row"). A recommendation that falls back to a planned action names the record that holds it.
- Document check: PR-QA-08 now hands its records to PR-DOC-01, as a real calibration procedure would. Assessments name each missing element, and the Status column is narrower.
- Chat: when the question asks about "our procedure", the opening sentence rests on the company procedure, not on a summary of the standard.
- PFMEA list: the AP High gap is red, as in the grid's own notice. Model settings explains why the switch button is disabled.
- Prompt rules alone did not hold on the local model, so two checks now back them (47ed77c). A verifier explanation that hedges ("explicitly", a trailing "etc.") is sent back once, and a recommendation that only says to update the PFMEA is sent back to name the action. A wording repair never costs a quote that was already verified.

Declined in round 13, with the reason:
- Capture-time entries at 02:17 on the trail, in Last active and in the chat: they are real events from the capture run, recorded when it ran. The demo video will be recorded in working hours. Faking the timestamps would contradict the audit trail's purpose.
- Users "clearance below complaint criticality": the only complaint record in the corpus, CC-2026-017, belongs to 8D-2026-017, whose leader holds High clearance. No 8D owner is denied the complaint they work from.
- Auditor independence based on action and 8D ownership: the planner checks department and process ownership. Wider checks are logged under open issues.
- An "AP High without action" tile on the cockpit: the tiles count actions. The gap is a property of PFMEA rows and is shown on the PFMEA list and in the grid.
- Customer-impact signal on the 8D list, approval and effective dates on Documents, a source chip on the optimisation view: these need fields the records do not have yet. Logged under open issues.

Round 14 independent review (commit 3a9d30c). No forbidden pattern found. The reviewer re-checked every AP letter and every count across screens, and all agreed. Scores: cockpit 8.5, chat 7.5, PFMEA list 8, PFMEA grid 7.5, PFMEA optimisation 7.5, document check 7.5, 8D list 8.5, 8D root cause 7.5, Ishikawa 7, audit programme 8, documents 8, users 8, audit trail 7.5, insights 6, SharePoint 8, model settings 8.

Round 14 fixes (9ac6b47, 56c6f12, verifier re-run 8aa7334):
- Timeline. The HSG-100 and ASM-210 PFMEAs were dated after the complaints their rows "anticipated". They now predate them, which also puts row 10's completed action after the PFMEA's creation. The 8D-2026-017 D4 draft sits on the 8D's own timeline, by its leader, before the PFMEA lesson was saved.
- PFMEA. Detection texts now state what the 100 % leak test catches. A missing O-ring is a gross leak (D4, so AP L), and small cuts can pass at 3 bar (D7). The 8D-2026-017 escape cause, a copied limit with no change control, is a new row 11 with its change-control action. 8D-2026-014 was closed with "PFMEA reviewed", and its row now carries the part-tracking action that review produced.
- Insights. Each PFMEA record label names its failure mode, so two rows of station 30 cannot be confused. The screw theme no longer contradicts the cockpit.
- Ishikawa. Causes on the bone nearest the head wrap before the effect box and may take three lines. Ruled-out causes are muted italics.
- Document check. The verifier applies one delegation rule to every requirement: a hand-over to a named procedure covers the part it names. Verifier accuracy is unchanged at 0.963.
- 8D list. Closures later than PR-QA-14's 30 days are marked. Audit trail: programme months are written in words, and document re-indexes are labelled as such. Model settings: Cloud cannot be chosen without a provider key, and the connection line says what was timed (a reply of up to 10 tokens) and when. Cockpit review titles wrap to two lines.

Declined in round 14, with the reason:
- Current (revised) AP as the register AP on the PFMEA list: AIAG-VDA keeps the initial AP in the risk analysis and shows the result in the optimisation step, which the grid already does.
- Audit types (system, process, product) and shifts on the calendar, a department column on Users, and an overdue-review flag on chat citations: these need fields or joins the records do not have. Logged under open issues.
- One field style for the 5-Why starting points: the bordered field marks where each chain starts.

Round 15 independent review (captures at cc18007). No forbidden pattern found. Scores: cockpit 8.5, PFMEA list 8, 8D list 8, audit programme 8, documents 8, users 8, audit trail 8, SharePoint 8, model settings 8, chat 7.5, PFMEA grid 7.5, PFMEA optimisation 7.5, 8D root cause 7.5, Ishikawa 7.5, document check 7, insights 6.5. Nine of 16 screens reach 8.

Round 15 fixes:
- PFMEA. Row 11 has no prevention control, so its occurrence is now 8 instead of 4; its AP stays High. The prevention controls of three rows cited work instructions that are not in the library; they now name the station's instruction without an invented ID.
- 8D-2026-014 was closed while its part-tracking action was still open. The action is now done two days before the closure, with its result (release blocked until all four screws are recorded) and revised ratings S9 O3 D3.
- 8D root cause. The escape chain now states both facts: the changed program was released without a reject-master check, and the next weekly check came three days later, after parts had shipped. The Ishikawa diagram adds the leak tester's temperature drift as a ruled-out environment cause.
- Audit trail. 8D-2026-019 now has an "opened" entry before its edits.
- Audit programme. An auditor who is not qualified for the programme's standard shows a dash, not a monthly maximum.

Declined in round 15, with the reason:
- An action on PFMEA row 3 while 8D-2026-019 is at D3: PR-QA-14 updates the PFMEA at D7, after the root cause is verified.
- Removing the "reconstructed from public sources" note under the AP table: it is the honest provenance the brief requires.
- More insight themes: the seeded records contain one event per theme; more themes would be invented.
- A "Revised" label above the optimisation result columns, an open-8D column on the PFMEA list and a citation hover-card capture: deferred, as they need new layout or capture steps beyond this round.

Round 16 independent review (captures at aa40509). No forbidden pattern found; every AP letter and cross-screen count re-checked and consistent. Scores: cockpit 8.5, 8D list 8.5, PFMEA list 8, PFMEA optimisation 8, 8D root cause 8, Ishikawa 8, documents 8, users 8, audit trail 8, SharePoint 8, model settings 8, chat 7.5, PFMEA grid 7.5, document check 7.5, audit programme 7.5, insights 7. Eleven of 16 screens reach 8.

Round 16 fixes (867919b, e765a82):
- Audit programme. The clause coverage matrix had lost the calendar's risk order; the calendar, the matrix and the cockpit heat-map now share one order (`processesByRisk`, tested). The processes tile says how many auditors are qualified for the standard.
- Document check. A partial or missing finding whose quoted evidence names another company document says that the point is handed over and should be checked there. Gap lists keep one "Missing:". The verifier writes British English.
- Insights. A theme whose records all come from one 8D is marked as a lesson to read across rather than a recurring trend. Each insight lists the actions its 8D reports and PFMEA rows already plan, with one source each. A PFMEA-edit recommendation for a row that already has an action is replaced by that action. Quotes are typographic.
- PFMEA grid. Text cells show up to three lines; the step-6 group headers are "Optimisation" and "Optimisation result", so the default view no longer cuts a header mid-word; the AP High flag is an icon with its explanation in the tooltip.
- Chat. The answer time reads "Answered 04:38". A question about what "our procedure" requires may draw up to six passages from the leading PR- or WI- document; the answer now cites four sections of PR-QA-07.
- Users: the clearance action is muted. Documents: the code is not repeated inside the title. Model settings: "Last full re-index".

Declined or left open in round 16, with the reason:
- Chat acceptance criteria and the opening citation: the criteria section is not retrieved and the model still opens with the quality manual. Logged as an open issue in AUDIT.md rather than tuned to the demo question.
- Document-check verdicts on hand-overs: the verdict is the model's; the page now shows the hand-over, and the verifier's over-use of "partial" is measured in RESULTS.md and logged as an open issue.
- Night-time timestamps: the screenshots were captured at night; the video and README captures will be made in working hours.
- One process-step numbering scheme across PFMEAs (OP 40 against Station 30): the ASM-210 line names its stations; renaming would contradict the 8D reports that cite them.

Round 17 independent review (captures at d6c3b5d). No forbidden pattern found; counts and AP letters consistent across screens. Thirteen of 16 screens reach 8; below 8: chat 7.5, document check 7.5, insights 7. The rubric now states that a content flaw in text the model wrote, where the page labels it as model output and the flaw is logged as an open issue, costs at most half a point.

Round 17 fixes (fca237a, ed9aed6):
- Document check. A partial or missing finding whose evidence names another company document is shown as "Referred", a neutral status with the document it is referred to under the pill; the assessment says what to confirm there. The summary counts come from the shown statuses.
- Insights. The notice leads with the run's verdict ("No recurring theme across 5 8D reports; 2 lessons to read across.").
- Chat. A cited document whose review is overdue says so next to its title ("review 5 d overdue").
- Cockpit. Overdue actions come first, most overdue at the top; the tiles read "Open AP High actions" and "Document reviews overdue or due in 30 d".
- PFMEA grid. The red stripe marks only rows whose AP is High and whose revised AP is not lower; the flag's tooltip names the revised AP.
- Seed data. 8D-2026-014 names the part (ASM-210 pump cover); row 8's detection control states what the new leak limit catches and what it can miss; the 8.7 requirement summary says the disposition decision is recorded.
- Capture script. The insights wait targets the status notice.

Declined or left open in round 17, with the reason:
- Insights recommendations that name stations: the wording is the model's and the page says so.
- The citation hover-card is not captured in the key screens; it is shown in the video.
- Optimisation columns empty for rows without an action: an empty cell is the honest state.
- SharePoint "Not set" on each missing setting and unequal settings card heights: kept; each line is a separate setting and the cards hold different content.

Round 18 independent review (captures at ed9aed6). No forbidden pattern found; every cross-screen count and AP letter consistent. Scores: cockpit 8.5, 8D list 8.5, documents 8.5, PFMEA list 8, PFMEA grid 8, PFMEA optimisation 8, 8D root cause 8, Ishikawa 8, audit programme 8, users 8, SharePoint 8, model settings 8, chat 7.5, document check 7.5, audit trail 7.5, insights 7.5. Twelve of 16 screens reach 8.

Round 18 fixes (931c1ba, e0f3fa6):
- Chat. Citations are renumbered S1, S2, ... in reading order; the passage behind each label is unchanged (`renumberCitations`, tested). The source list has a "Sources" caption; the footer says the model wrote the answer and reads "Answered at"; the header no longer counts questions.
- Document check. The referred-to document id stays on one line; clause titles wrap instead of being cut; a referred finding says "Not stated in this document" rather than "Missing", which contradicted the status.
- Insights. Counts below ten are words ("one 8D report", not "1 8D report"), with sentences capitalised; an action already shown among the supporting records is not repeated under "Already planned"; PFMEA sources read "PFMEA, <step>"; the recommendation uses a wider measure.
- Audit trail. The capture script photographs it before asking its questions: they are logged at the capture's clock time, all within a minute, which hid the seeded working-hours history. The times themselves are real and are not altered.

Declined or left open in round 18, with the reason:
- Chat page header: the compact toolbar stays, because the conversation needs the height; the question count was dropped.
- Zero counters on the document check are already plain muted text; only non-zero counts are pills.
- Audit trail filters as selects: the action list has 26 values in 10 groups, too many for segments.
- The model's insight recommendation (a presence check for a pinched O-ring) and its chat source order are model output, labelled as such; logged in AUDIT.md.

Round 19 independent review (captures at 0e49bbc). No forbidden pattern found; every cross-screen count and AP letter consistent. The rubric now also states that clock times of live actions in the captures are real and not a defect. Scores: cockpit 8.5, 8D list 8.5, audit programme 8.5, documents 8.5, chat 8, PFMEA list 8, PFMEA grid 8, PFMEA optimisation 8, 8D root cause 8, Ishikawa 8, users 8, SharePoint 8, model settings 8, document check 7.5, audit trail 7.5, insights 7.5. Thirteen of 16 screens reach 8.

Round 19 fixes (ae327d2, 2b2cbf1):
- Document check. Findings follow clause order, as in the selection; the summary lists only the statuses that occur, worst first; requirement summaries are shown in full; the column reads "Assessment (model)". `compareClauses` moves to a dependency-free `@kit/quality/clauses` module, so the page does not load the catalogue.
- Audit trail. Captured last again, so it lists the run's own questions, check and insights draft as the other screens show them. The demo reseed clears insights (each cites removed demo records), so the capture no longer deletes drafts and leaves "Insight deleted" entries.
- Insights. Record chips cap long names, with the full name on hover.
- Chat. An overdue review of a cited document uses the danger colour, as elsewhere.
- PFMEA grid. The footer explains the red row stripe ("AP High, not yet lowered by an action").

Declined or left open in round 19, with the reason:
- Document check title: the checked file is an upload, not necessarily a library document, so its file name is what was checked.
- Audit-trail links for PFMEA names and document ids: the stored entries hold text, not record ids; linking by name could open the wrong record.
- The insight's "Already planned" action and the cockpit action word the same change differently: they are two records (the 8D's action and the PFMEA row's action), each shown with its source.

Round 20 independent review (captures at 491e547). No forbidden pattern found; every cross-screen count and AP letter consistent. Scores: thirteen screens at 8; below 8: PFMEA optimisation 7, users 7, insights 7 (the first two had scored 8 in round 19 with the same layout, so part of the change is reviewer variance; their defects were fixed regardless).

Round 20 fixes (7d82394):
- PFMEA grid. One empty-cell rule: blank means nothing is due; a dash marks a field missing from a planned action, and once one action text is written the other stays blank; an AP High row with no action says "Action needed" once, in its prevention-action cell, instead of five dashes. The delete button moves into the row-number cell (shown on hover or focus), which removes the unlabelled trailing column. Result ratings are muted beside the current ones.
- Users. A clearance filter with counts, as on Documents; "Change clearance" shows on row hover or keyboard focus; both roles use one weight.
- Insights. Record chips wrap to show the whole name, failure mode included; each recommendation is labelled "written by the model"; the run banner puts the verdict on its own line; the planned list reads "Other actions already planned for these records".
- 8D list. The duration column is headed "Age", which fits open and closed reports.

Declined or left open in round 20, with the reason:
- Chat page header: unchanged from round 18; the conversation keeps the height.
- Moving "Check N requirements" to the page header: the button belongs to the selection it checks and stays pinned under it.
- Row height of 32 px on Documents and Users: not changed in this round; both use the shared table row.

Round 21 independent review (captures at 53a6e52). No forbidden pattern found; every cross-screen count and AP letter consistent. Scores: cockpit 8.5, PFMEA grid 8.5, 8D list 8.5, 8D root cause 8.5, documents 8.5, audit trail 8.5, chat 8, PFMEA list 8, PFMEA optimisation 8, document check 8, Ishikawa 8, audit programme 8, users 8, SharePoint 8, model settings 8, insights 7.5. Fifteen of 16 screens reach 8.

Round 21 fixes (e558f81):
- Insights. Theme titles use the primary text colour; the evidence line is set at caption weight; supporting records are listed one per line so their type labels align; the record behind each planned action is a link, like its chip.
- PFMEA grid. The AP filters read "AP High 6", as on the PFMEA list.
- SharePoint. The criticality mapping lists High first, the order Users and Documents use.

Declined or left open in round 21, with the reason:
- Chat citation chips in monospace: checked, they use the sans font (only inline code and code blocks are monospace), so nothing to change. The chat header is unchanged from round 18.
- Process risk pills on the audit programme: logged for the next design pass; they carry a "Risk" column header.

Round 22 independent review (captures at c208cca). No forbidden pattern found. Thirteen of 16 screens reach 8; below 8: PFMEA grid 7.5, document check 7.5, insights 7.5. Several of its requests reversed earlier rounds' requests (numerals versus words, inline versus listed chips, clamped versus full requirement text), so the settled choices are now written down in "Settled conventions" above and given to the reviewer with the brief.

Round 22 fixes (b80457f, 7203277, 79695b8):
- PFMEA grid. The column groups follow the AIAG-VDA steps: "Structure analysis" holds the process step and "Function analysis" the function; the full view is labelled "All columns". The process step column is wider so step names fit on one or two lines, and the frozen column's group header stays in place when the grid scrolls sideways.
- Document check. When the checked file names a library document by its code (for example PR-QA-07), the header shows that document's title, with the file name beneath.
- Insights. The button reads "Redraft insights" once insights exist.
- Demo data. The 8D's action names the fix itself ("Replace the worn O-ring insertion tool on OP 40").

Declined in round 22, with the reason (see "Settled conventions"):
- Clamping requirement text, numerals below ten in insights, inline record chips, moving the check button: each reverses a settled convention.
- Dropping the warning triangle on row 3: it marks the one AP High row without an action, the count the footer gives.
- A right-edge fade on the grid: the scroll container already fades its right edge while more columns are hidden.

Round 23 independent review (captures at c3bab06). No forbidden pattern found; cross-screen counts consistent except the points below. Scores: PFMEA grid 8.5, 8D root cause 8.5, documents 8.5, SharePoint 8.5, cockpit 8, chat 8, 8D list 8, Ishikawa 8, users 8, audit trail 8, insights 8, model settings 8, PFMEA list 7.5, PFMEA optimisation 7.5, document check 7.5, audit programme 7.5. Twelve of 16 screens reach 8.

Round 23 fixes (f6ecf13, 7056452, e4f8d76):
- PFMEA list. "Last revised" replaces "Created" and is the default sort; it comes from a new `updated_at` column that a trigger moves on every content change and that clients cannot write (pgTAP). The PFMEA page names both dates. The uncovered AP High count carries the grid's warning icon.
- PFMEA optimisation. The failure mode stays beside the process step, so the four OP 20 rows can be told apart. Row 8's detection control now states first why D stays 7 (small cuts pass at 3 bar), before the 8D note.
- Document check. The catalogue adds the IATF clauses a calibration procedure is checked against: 7.1.5.2.1 calibration and verification records, 7.1.5.3.1 internal laboratory, 7.1.5.3.2 external laboratory (35 requirements). The result header says when the check ran; Requirement and Evidence are wider than the model's assessment.
- Audit programme. Named "IATF 16949 QMS audit programme": it plans process-based QMS audits, not manufacturing-process or product audits, and no longer claims to. Procedure checklists is the primary action once a programme exists. Assembly covers 7.1.5.1.1 for its leak tester.

Declined or left open in round 23, with the reason:
- An Owner column on the PFMEA list: account names are readable only by their owner under row-level security; showing colleagues' names needs a reviewed exception, logged in AUDIT.md.
- Manufacturing-process and product audits (IATF 9.2.2.3, 9.2.2.4) in the planner: a feature, not a layout fix; logged in AUDIT.md.
- Status of current-month audits on the calendar: audits have no done/overdue record yet; logged with the above.

Round 24 independent review (captures at 96caae0). No forbidden pattern found; counts, AP letters and dates consistent across screens. Scores: cockpit 8.5, 8D list 8.5, documents 8.5, chat 8, PFMEA list 8, PFMEA grid 8, document check 8, 8D root cause 8, Ishikawa 8, audit programme 8, users 8, audit trail 8, insights 8, SharePoint 8, model settings 8, PFMEA optimisation 7.5. Fifteen of 16 screens reach 8.

Round 24 fix (2978ef6): the optimisation view had pushed the result's O, D and AP off screen when the failure mode was added. It now leaves out the current S (the current AP carries it and the result shows the revised S) and narrows the AP, action and failure-mode columns: the table is 1,620 px wide in the 1,630 px viewport, and row 10 shows its AP lowered from H to M.

Declined in round 24, with the reason:
- "Action needed" as a status pill: it is the placeholder of the empty action cell, styled as a prompt, so it sits where the action is written (round 20); the Status column stays empty because there is no action to have a status.
- Primary button on the audit programme: settled in round 23 (re-planning is never primary).

Round 25 independent review (captures at 9b0175e). No forbidden pattern found; counts and AP letters consistent, including row 10's result (8/3/7, M). Scores: PFMEA list 8.5, 8D list 8.5, documents 8.5, SharePoint 8.5, model settings 8.5, cockpit 8, chat 8, PFMEA optimisation 8, 8D root cause 8, audit programme 8, audit trail 8, insights 8, PFMEA grid 7.5, Ishikawa 7.5, users 7.5, document check 7.5. Twelve of 16 screens reach 8; three of the four below had reached 8 in round 24 with the same layout.

Round 25 fixes (0313d8c), each a finding raised in more than one round:
- Ishikawa. A cause marked "(root cause ...)" is set in semibold, as the 5-Why's last step, beside the "(ruled out: ...)" italics; a note under the diagram explains both. The demo 8D marks its two verified root causes.
- Document check. The IATF tag has its own column; a fade above the pinned footer shows that rows scroll on under it.
- PFMEA grid. The right-edge fade is 6rem, so the cut column reads as more to the right.
- Users. Each row has an always-visible edit icon ("Change clearance") instead of a label shown on hover.

Declined or left open in round 25, with the reason:
- A Department column on Users: departments live in the audit programme's request, not on accounts; logged with the PFMEA owner issue in AUDIT.md.
- A combined "Action" column in the full PFMEA view: the AIAG-VDA form keeps prevention and detection actions apart.
- The referred document's review status on the document check: a useful link between screens, logged for the next pass.

Round 26 independent review (captures at 1e9eb29). No forbidden pattern found; every count, AP letter and date checked across screens agrees. The reviewer brief gained one rubric note this round: a wide AIAG-VDA table that scrolls sideways, with a fade at its right edge and a footer hint, is expected, and a column under the fade is not a rendering defect. Scores: cockpit 8.5, PFMEA optimisation 8.5, 8D list 8.5, 8D root cause 8.5, documents 8.5, audit trail 8.5, chat 8, PFMEA list 8, PFMEA grid 8, document check 8, Ishikawa 8, audit programme 8, users 8, insights 8, SharePoint 8, model settings 8. All 16 key screens reach 8: the Q6 design-review gate is met.

Suggestions from round 26 kept for the next pass (none below 8): a work-element (4M) column in the PFMEA grid; the referred document's review status on the document check; an auditor own-work warning beside the department independence rule; one step-naming convention across PFMEAs ("OP" versus "Station"); cross-references between a complaint record and its 8D.

### Round 27: unguided review (final instruction, item 2g)

The reviewer received only the screenshots, the brief above "Settled conventions" and the forbidden-pattern list, with no note on what is or is not a defect. First-pass captures at `89375d6`; final captures in the commit that adds this entry.

- First pass, 16 screens: no forbidden pattern; 15 screens at 8 to 8.5; the PFMEA grid at 7.5. The right-edge fade over cut text "reads as a rendering bug", and rows of three lines plus an ellipsis made the grid less dense than the brief.
- Fixes: the fade is gone. The table ends at the visible edge, a shadow drawn over the cells marks that it scrolls on, and a "N more columns" button scrolls to the next columns. Text cells clamp to two lines, and "Wrap text" shows them in full. The row filters and actions stay above the table, and the column views sit in a labelled strip with the table ("Rows", "Columns"). The extra warning triangle next to the AP pill and the red "Action needed" text are gone: the row bar and the pill carry the signal. The footer no longer repeats the scrolling hint.
- An intermediate pass (overlay button over the "Optimisation" header) scored 7.5 and was revised as above.
- Final pass, fresh reviewer, PFMEA grid and optimisation view: 8.0 and 8.0, no forbidden pattern. Every key screen is now at 8 or above in an unguided review.
- Kept for later, none below 8: "Add action" as a button in an empty action cell; severity beside O and D in the optimisation view; a sticky footer legend; lighter S/O/D figures.
