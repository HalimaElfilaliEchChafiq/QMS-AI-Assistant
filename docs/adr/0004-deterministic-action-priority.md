# 0004. Deterministic Action Priority and validated PFMEA rows

Date: 2026-12-21. Status: accepted. The table itself is covered by [0005](0005-action-priority-table.md).

## Context
The PFMEA route asked the LLM for free-form Markdown, including the risk ranking. Language models are unreliable at table lookups, and an AIAG-VDA PFMEA is judged on its Action Priority.

## Decision
- `@kit/quality` computes AP with a pure function over a validated table object; the model proposes severity, occurrence and detection only.
- The PFMEA route asks for JSON constrained by `PFMEA_DRAFT_JSON_SCHEMA` (Ollama `format`, OpenAI-compatible strict `json_schema`, or a schema instruction for Anthropic). The schema stays within the subset accepted by OpenAI strict mode; Zod enforces the remaining rules.
- Rows are validated with Zod (integer ratings 1-10, non-empty texts). A deterministic repair step fixes formatting slips (numeric strings, snake_case keys) but never clamps out-of-range ratings: such rows are kept in `invalid_rows` for an engineer. Any AP sent by the model is discarded.
- Reports store the validated rows, the invalid rows, and the identifier of the AP table used.

## Consequences
AP correctness is a property of code and data, tested on all 1,000 combinations. The first-pass validity rate is returned with every generation, so the evaluation harness can measure it.
