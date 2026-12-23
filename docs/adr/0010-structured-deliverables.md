# 0010. Structured deliverables: audit programme, verifier, 8D and PFMEA export

Date: 2026-12-22. Status: accepted.

## Context
The original audit planner, document verifier and checklist generator returned free-form model output (Markdown or loosely parsed JSON). Nothing checked that an auditor was independent of the audited process, that every clause in scope was covered, or that a verifier finding pointed to text that exists in the document. The brief (A.2) asks for a clause-coverage matrix with an independence check, a verifier that returns a gap list with citations, an 8D assistant with 5-Why and Ishikawa data, and a PFMEA export in the standard layout.

The requirements also cannot reproduce ISO 9001 or IATF 16949 text, which is copyrighted (G.2).

## Options considered
Audit programme:
1. Ask the model for a plan and validate it afterwards. A model-built calendar can fail the rules in many ways, and each repair round costs a model call.
2. Plan deterministically and leave the model out of the planner. Chosen: the rules (frequency by risk, independence, qualification, monthly capacity, coverage) are fully specified, so a deterministic planner is exact, instant and testable. `validateProgram` re-checks every rule separately, so a planner bug cannot pass silently. The route refuses to return a programme that fails validation.

Verifier evidence:
1. Trust the model's verdict and citation. This is how the original verifier worked; it can cite text that does not exist.
2. Require a quote and check it word for word against the passage the model names. Chosen: the check is cheap and deterministic. A verdict that fails the check is sent back once, and then reported as `needs-review`, not counted as met. Candidate passages are chosen by a lexical score over the catalogue keywords and summary words. A requirement with no related passage is reported missing without a model call.

8D:
- The report is a typed structure with defaults, so a draft can be checked at any stage. Discipline rules follow common 8D practice (CQI-20 and IATF 16949 10.2.3 summaries): verified containment, separate occurrence and escape root causes with an action each, implementation records, and the PFMEA and control plan reviewed before closure. From D4 on, a discipline is complete only when the earlier ones are.
- The model drafts only the root-cause analysis (two 5-Why chains and a 6M Ishikawa diagram) under a JSON schema, with one repair. The user edits the draft. Hypotheses are marked "(to verify)".

Excel library (checked on 2026-12-22 with `npm view` and `npm audit`):
| Library | Version | Licence | Last publish | Audit of its dependency tree |
|---|---|---|---|---|
| exceljs | 4.4.0 | MIT | 2024-12 | 2 high, 1 moderate |
| write-excel-file | 4.1.21 | MIT | 2026-12 | not flagged |

Chosen: write-excel-file. It supports merged cells, styles, column widths and frozen rows, which the form layout needs. read-excel-file 9.3.31 (MIT, same author) is a development dependency, used only so the tests can read the workbook back.

Requirement catalogue: `packages/quality/data/requirements.json` holds 35 requirements (ISO 9001 and IATF 16949 additions). Each has a summary and evidence questions written in our own words, and is identified by clause number and a short heading only.

## Consequences
- Audit programmes are reproducible and explainable. A missing auditor or an uncovered clause becomes an issue the user sees, never a silent gap.
- The verifier is slower than one large prompt (one model call per requirement, two with repair), so a request is limited to 12 clauses. In exchange, every reported piece of evidence exists in the document.
- The catalogue is a summary, not the standard. Users must read the purchased standards for the normative text. The catalogue's `$comment` and the verifier page say so.
- 8D reports are checked but not yet stored; storage needs a table with row-level security, planned with the 8D page in phase 6.
- Frequency by risk is three audits per cycle for high-risk processes, two for medium and one for low, spread over the cycle; requests are capped (200 processes, 100 auditors, 60 clauses per process).
- `validateProgram` re-checks a finished programme with its own code for months, qualification, independence, load, windows and coverage (it shares only the request schema with the planner), so a planner bug cannot also hide in the check. An unstaffed audit must carry the right issue, and the issue must be true: no qualified independent auditor exists, or every one is fully booked in the audit's window.
- A quote that passes the check proves the text exists in the document, not that it satisfies the requirement. The quote must have at least six words and match on whole words. When any candidate passage looks like an instruction to the model ("ignore previous instructions", "auditor note:", "mark this requirement as met"), the requirement goes to `needs-review` before any model call; this heuristic catches common injection phrasing, not every possible one, and flags no passage of the demo corpus. Passages are sent as fenced, untrusted data.
- The Excel export validates the stored rows again and recomputes Action Priority with the configured table; a report with invalid rows is refused (HTTP 409) rather than exported.
