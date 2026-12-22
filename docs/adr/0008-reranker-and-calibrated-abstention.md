# 0008. Cross-encoder reranker and calibrated abstention

Date: 2026-12-22. Status: accepted.

## Context
Hybrid search ranks with reciprocal rank fusion of two first-stage scores; neither reads the question and the passage together. The brief asks for a local cross-encoder reranker (A.2) chosen by a bake-off with a rule written in advance: best nDCG@10 within 150 ms for 50 candidates (A.2b).

Finding A.1.5: the old confidence score was a hand-weighted mix (0.5 similarity, 0.3 coverage, 0.2 freshness) with fixed thresholds, and the hallucination guard answered whenever any dense similarity reached 0.35. On the gold set that guard never abstained (`reports/abstention.md`).

## Options considered
Reranker serving:
1. Transformers.js or ONNX Runtime inside the Next.js server. Keeps one process, but CPU-only on Windows without extra work, and every web worker would load the model.
2. Hugging Face Text Embeddings Inference in Docker. Fast, but GPU support for the RTX 50 series under WSL2 was not confirmed on this machine.
3. A small FastAPI service with sentence-transformers and PyTorch built for CUDA 12.8. Chosen: supports all three candidates with one code path, runs natively on the laptop GPU and in a container.

Abstention:
1. Keep fixed thresholds and tune them by hand. Not calibrated, and it does not say how often "high" is right.
2. Logistic regression over retrieval features, evaluated by cross-validation, with a reliability table. Chosen: few parameters for a small data set, probabilities that can be checked, and a deterministic model file.
3. Ask the LLM whether the context answers the question. Adds a model call to every question, and its confidence is itself uncalibrated.

## Decision
- `services/reranker`: `POST /rerank` and `GET /health`, the model and revision pinned in settings, fp16 on CUDA, pairs sorted by length and scored in batches of 8, limits on documents and characters per request. `HybridSearch` reranks its top 30 candidates when `RERANK_URL` is set, and keeps the hybrid order if the service fails.
- Model: **bge-reranker-v2-m3** (`reports/model_selection.md`). No candidate met 150 ms for 50 candidates on this laptop (bge: 271 ms p50). Qwen3-Reranker-0.6B scored marginally higher, with overlapping intervals, at 2.9 times the latency; mxbai-rerank-large-v2 was slower and not better. bge raises hybrid MRR@10 from 0.930 to 0.947 and nDCG@10 from 0.944 to 0.957, at 167 ms p50 for the 30 candidates the application reranks.
- Calibrated abstention (`packages/llm/src/abstention.ts`): features from the top 5 results (top rerank score, margin between first and second rerank score, top dense similarity, log of the top BM25 score), fitted by `pnpm --filter @kit/eval eval:abstention` with IRLS and L2 = 1, and evaluated by seeded, stratified 5-fold cross-validation. Labels come from the gold set: a query is answerable when the evidence is among the top 5 results for a user allowed to read it. Unanswerable questions, and questions asked by users without clearance for the evidence, are labelled as must-refuse. The model file is validated with Zod on load. Without a model, or when the model needs reranker features and the reranker did not run, the legacy rule applies.
- When abstention refuses, the chat route returns a fixed sentence without calling the model.

## Consequences
- Out of fold: abstention accuracy 0.941, answer rate 0.939, Brier score 0.051, expected calibration error 0.053; all 14 unanswerable questions refused. The old guard: abstention accuracy 0.000.
- Amendment (2026-12-22, ADR 0013): similarity scales differ between embedding models, so the model file records the embedding model it was fitted on (`embeddingModelId`). Two fits are bundled, one for BGE-M3 (`abstention-model.json`) and one for prefixed nomic (`abstention-model-nomic.json`, `reports/abstention-nomic.md`, identical to the original fit), and the chat route picks the one matching the search's embedder; with none matching, the legacy rule decides and the route logs a warning. Refitted on BGE-M3 retrieval: abstention accuracy 0.909 [0.79, 1.00], answer rate 0.940, Brier 0.054, ECE 0.025; 14 of 14 unanswerable and 16 of 19 no-clearance questions refused (17 of 19 with nomic). Source: `reports/abstention.md`.
- The calibration set is small (116 queries) and synthetic, written by the author of the corpus. The weights must be refitted on real plant questions before the probabilities are trusted; refitting is one command.
- The reranker needs a Python service and about 1.2 GB of GPU memory. CI does not run it; the evaluation gate there checks hybrid retrieval and leakage.
- Open: ONNX Runtime or TensorRT inference and a smaller candidate pool, to reach the 150 ms budget.
