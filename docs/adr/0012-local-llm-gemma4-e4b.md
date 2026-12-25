# 0012. Local LLM: Gemma 4 E4B

Date: 2026-12-22. Status: accepted.

## Context
The local model answers questions with citations, drafts PFMEA rows and root-cause analyses under a JSON schema, and judges evidence in the verifier. The latency budget is time to first token p95 at most 1.5 s and full answer p95 at most 6 s on the RTX 5060 Laptop GPU (8 GB), next to the embedder and the reranker. The rule, written before the runs, was: Qwen3.5-9B unless it fails the budget; otherwise the best answer quality within it.

## Options considered
| Model | Licence | Quality (grounded hits; supported sentences; passage citation precision) | First token p95 | Total p95 | VRAM |
|---|---|---|---|---|---|
| Qwen3.5-9B | Apache-2.0 | 0.928; 0.925; 0.469 | 14.6 s (rerun 16.3 s) | 25.2 s (rerun 27.0 s) | 5,531 MiB |
| Gemma 4 E4B | Apache-2.0 | 0.904; 0.961; 0.635 | 1.28 s | 2.47 s | 4,546 MiB |
| Qwen3.5-4B | Apache-2.0 | 0.843; 0.897; 0.507 | 1.44 s | 4.06 s | 3,752 MiB |

All three abstain correctly on 0.931 of the gold questions and produce schema-valid PFMEA rows on the first try. Sources: `reports/model_selection.md`, `reports/answers.md`, `reports/llm/`.

## Decision
Gemma 4 E4B, served by Ollama as `gemma4:e4b` with thinking off (`OLLAMA_THINK=off`, the setting used in every run). It is the default in `.env.example` and in `llm_config` (migration `20261222000000_default_llm_gemma4.sql`). Qwen3.5-4B is the documented fallback for machines with less free VRAM.

## Consequences
- Answers start in about 0.7 s (p50) instead of about 10 s; citation precision improves; grounded hits drop by 0.024, inside the 9B's interval.
- With the 9B, about 510 MiB of the 8 GB stayed free and latency was about ten times the isolated probe; we did not isolate the cause. A machine with more VRAM could re-run the bake-off with `pnpm --filter @kit/eval eval:answers`.
- Ollama's reported VRAM for Gemma 4 (375 MiB) is wrong by an order of magnitude; VRAM is measured as an `nvidia-smi` delta.
- The migration switches every settings row still on `qwen3.5:9b`, including one an administrator chose on purpose (the two cases cannot be told apart; its comment says otherwise and is left as committed). Such an administrator can switch back in Settings.
- Thinking is off by default; turning it on changes latency and has not been evaluated.

## Amendment, 2026-12-22: text-only variant and the 173-question gold set
- The default is now `qualitypilot/gemma4-e4b-text`. It is `gemma4:e4b` without its 946 MiB vision and audio projector, and `pnpm models:setup` derives it from the pulled model (commit `3b4b4ed`). BGE-M3 runs on the CPU. With every model loaded, 2,350 MiB of GPU memory stay free, against 549 MiB before (`reports/vram/stack-*.json`).
- The bake-off was re-run on the 173-question gold set at one commit (`ecf9ce6`, 173 questions, 212 answers, `reports/answers.md`). The decision stands.
  - Qwen3.5-9B has more GPU memory in this run, but it still fails the budget: first token p95 2.27 s, total p95 6.63 s.
  - Gemma 4 E4B (text): first token p95 1.33 s, total p95 2.10 s, supported sentences 0.970, passage citation precision 0.620, grounded hits 0.876 [0.82, 0.93].
  - Qwen3.5-4B: first token p95 1.42 s, total p95 3.63 s, supported sentences 0.792, grounded hits 0.863.
- The gold set v1 numbers in the table above are superseded. The current table is in `reports/model_selection.md`.
