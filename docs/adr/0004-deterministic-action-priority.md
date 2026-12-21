# 0004. Deterministic Action Priority and validated PFMEA rows

Date: 2026-12-21. Status: accepted.

## Context
The PFMEA route asked the LLM for free-form text including the risk ranking. Language models are unreliable at table lookups, and an AIAG-VDA PFMEA is judged on its Action Priority.

## Decision
`@kit/quality` computes AP with a pure function over the AIAG & VDA (2019) table. The model proposes S/O/D only; rows are validated with Zod (integers 1-10, non-empty texts). A deterministic repair step fixes formatting slips (numeric strings, snake_case keys) but never clamps out-of-range ratings: such rows are flagged for an engineer. Any AP sent by the model is discarded.

## Consequences
AP correctness is a property of code, tested on all 1,000 combinations and for monotonicity. The table transcription itself still needs a cell-by-cell check against the handbook (`docs/AUDIT.md`, "AP table verification").