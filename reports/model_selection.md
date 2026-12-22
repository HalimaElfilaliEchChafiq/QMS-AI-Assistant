# Model selection

Bake-offs required by CLAUDE.md B.9. Each section states the selection rule written before the measurements, the candidates, the measured results and the decision. Licences, pinned revisions and sizes are in `docs/MODELS.md`.

Hardware for every measurement: Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47), Windows 11 Home on AC power, Windows power plan "Balanced". The GIGABYTE performance mode is set in a vendor application that these scripts cannot read, so it is not recorded; the GPU stayed in power state P2 between requests, which inflates short-burst latency.

## Reranker

Rule (CLAUDE.md A.2b): best nDCG@10 within 150 ms for 50 candidates.

Command: `bash scripts/rerank_bakeoff.sh` (all candidates in one run, 2026-12-22, commits `d174423` and `d3082c1` with the evaluation changes of this session uncommitted). For each candidate the script starts `services/reranker` at a pinned revision (fp16 on CUDA, length-sorted batches of 8), runs the retrieval evaluation in `rerank` mode (97 gold questions, clause chunker, prefixed nomic embedder, cross-encoder over the top 30 hybrid candidates), then measures 30 requests of 30 and of 50 passages whose lengths follow the clause-chunk distribution of the corpus (`scripts/rerank_latency.py`).

Quality on the 83 scored questions (brackets: 95 % bootstrap intervals; nDCG@10 counts the first relevant chunk, see `reports/eval.md`):

| Model | nDCG@10 | MRR@10 | Recall@1 | Recall@5 | Leaked queries |
|---|---|---|---|---|---|
| none (hybrid only) | 0.944 [0.905, 0.977] | 0.930 | 0.892 | 0.988 | 0 / 97 |
| BAAI/bge-reranker-v2-m3 | 0.957 [0.920, 0.987] | 0.947 [0.905, 0.982] | 0.916 | 0.988 | 0 / 97 |
| Qwen/Qwen3-Reranker-0.6B | 0.962 [0.927, 0.991] | 0.953 [0.914, 0.986] | 0.928 | 0.988 | 0 / 97 |
| mixedbread-ai/mxbai-rerank-large-v2 | 0.956 [0.919, 0.987] | 0.945 [0.902, 0.980] | 0.916 | 0.976 | 0 / 97 |

Latency and memory (server-side time per request, 30 requests after 3 warm-up requests; peak GPU memory reported by PyTorch):

| Model | 30 passages p50 / p95 ms | 50 passages p50 / p95 ms | Peak GPU memory |
|---|---|---|---|
| bge-reranker-v2-m3 | 167 / 229 | 271 / 291 | 1,191 MB |
| Qwen3-Reranker-0.6B | 496 / 580 | 776 / 816 | 1,264 MB |
| mxbai-rerank-large-v2 | 1,039 / 1,170 | 1,567 / 1,642 | 3,224 MB |

Files: `reports/eval/retrieval-rerank-<model>.json`, `reports/rerank/latency-rerank-<model>-<30|50>.json`, `reports/rerank/rerank-<model>.health.json`, `reports/rerank/bakeoff-final.out`.

Decision: **bge-reranker-v2-m3**.
- No candidate meets the 150 ms budget for 50 candidates on this laptop. The rule therefore selects nothing, and the fallback is the fastest candidate whose quality is not measurably below the best one.
- Qwen3-Reranker-0.6B has the highest point estimates (nDCG@10 +0.005, MRR@10 +0.006 over bge), with intervals that overlap almost entirely, at 2.9 times the latency.
- mxbai-rerank-large-v2 is not better than bge on any metric, is six times slower, and needs 3.2 GB of VRAM, which does not leave room for a 9 B LLM in 8 GB. It loses recall@5 (0.976 against 0.988 without reranking).
- bge improves on hybrid alone at a cost of 167 ms p50 for the 30 candidates the application reranks.

Measured miss: bge needs 271 ms p50 for 50 candidates, not 150 ms. Open options, not yet measured: ONNX Runtime or TensorRT inference, a smaller candidate pool (20), the GPU's maximum-performance power mode.

## Embeddings

Rule, written before the run: best recall@5 on the gold set, then MRR@10, among models with a permissive licence that fit in VRAM next to the LLM and the reranker. Qwen3-Embedding-4B was to be tried only if VRAM allowed; it does not (Gemma 4 E4B takes 4,546 MiB, the reranker about 1,200 MiB, the desktop about 2,000 MiB of 8,151 MiB), so it was not run.

Source: `reports/embeddings.md` (commit `ba03684`, `pnpm --filter @kit/eval eval:embeddings`). Dense retrieval only, exact cosine in memory over the same clause chunks for every model, 83 scored questions, 95 % bootstrap intervals over questions.

| Model | Licence | Dim. | Recall@5 | MRR@10 | Index chunks/s | Query p50 ms | VRAM (nvidia-smi delta) |
|---|---|---|---|---|---|---|---|
| nomic-embed-text v1.5 (prefixed, previous default) | Apache-2.0 | 768 | 0.988 [0.96, 1.00] | 0.919 [0.87, 0.96] | 69.6 | 47 | 470 MiB |
| Qwen3-Embedding-0.6B | Apache-2.0 | 1,024 | 0.976 [0.94, 1.00] | 0.868 [0.81, 0.93] | 50.8 | 51 | 1,283 MiB |
| BGE-M3 | MIT | 1,024 | 1.000 [1.00, 1.00] | 0.947 [0.91, 0.98] | 46.8 | 53 | 812 MiB |
| EmbeddingGemma-300m | Gemma Terms of Use | 768 | 0.988 [0.96, 1.00] | 0.915 [0.87, 0.96] | 59.4 | 48 | 805 MiB |

Decision: BGE-M3 (ADR 0013). It is first on both criteria, but the margin is small: it finds the one question nomic misses at rank 5, and the intervals overlap. EmbeddingGemma is under the Gemma Terms of Use, which add use restrictions; it would have been excluded by the licence clause had it won. Cost: indexing is 33 % slower than nomic (46.8 against 69.6 chunks/s) and it uses 342 MiB more VRAM.

End to end through the database after adoption (`reports/eval/retrieval-bge-m3.json`, commit `7941e7b`, HNSW index, row-level security, clause chunker), against the last nomic run (`reports/eval/retrieval-rerank-bge-reranker-v2-m3.json`, commit `d174423` with uncommitted changes):

| Mode | nomic recall@5 | nomic MRR@10 | BGE-M3 recall@5 | BGE-M3 MRR@10 |
|---|---|---|---|---|
| Dense | 0.988 | 0.919 [0.87, 0.96] | 1.000 | 0.947 [0.91, 0.98] |
| Hybrid (dense + BM25, RRF) | 0.988 | 0.930 [0.88, 0.97] | 1.000 | 0.941 [0.90, 0.98] |
| Hybrid + reranker (the application's path) | 0.988 | 0.947 [0.90, 0.98] | 1.000 | 0.959 [0.92, 0.99] |

The dense numbers through HNSW equal the in-memory exact-cosine numbers, so the index loses nothing on this corpus. Leaked queries: 0 of 97 in every mode.

## Local LLM

Rule (A.2b), written before the runs: Qwen3.5-9B unless it fails the latency budget (time to first token p95 at most 1.5 s, full answer p95 at most 6 s); otherwise the candidate with the best answer quality within the budget. Quality is read from grounded hits, supported sentences, citation precision, abstention accuracy and PFMEA schema validity.

Answer evaluation: `pnpm --filter @kit/eval eval:answers --label <label> --model <model> --think off --reranker http://127.0.0.1:8090`, 97 gold questions, 95 % bootstrap intervals over questions. Source: `reports/answers.md` and `reports/eval/answers-*.json` (command, commit, date and hardware in each file). RTX 5060 Laptop 8 GB, Ollama 0.40.21, Q4_K_M weights, embedder and reranker resident.

| Model | Grounded hits | Supported sentences | Citation precision (passage / document) | Abstention accuracy | PFMEA valid first / after repair | First token p50 / p95 ms | Total p50 / p95 ms | VRAM (nvidia-smi delta) |
|---|---|---|---|---|---|---|---|---|
| qwen3.5:9b | 0.928 [0.87, 0.98] | 0.925 | 0.469 / 0.709 | 0.931 | 1.000 / 1.000 | 10524 / 14643 | 16269 / 25227 | 5,531 MiB |
| qwen3.5:9b (rerun) | 0.928 [0.87, 0.98] | 0.939 | 0.474 / 0.682 | 0.931 | 1.000 / 1.000 | 11581 / 16273 | 17588 / 27045 | 5,531 MiB |
| qwen3.5:4b | 0.843 [0.76, 0.92] | 0.897 | 0.507 / 0.757 | 0.931 | 1.000 / 1.000 | 902 / 1439 | 2225 / 4058 | 3,752 MiB |
| **gemma4:e4b** | 0.904 [0.84, 0.96] | 0.961 [0.94, 0.98] | 0.635 / 0.794 | 0.931 | 1.000 / 1.000 | 656 / 1278 | 1187 / 2473 | 4,546 MiB |

Latency probe (`scripts/llm_latency_probe.py`, 1.9k-token prompt, 200 generated tokens, 5 runs, thinking off; `reports/llm/probe-*.json`), reranker resident: Qwen3.5-9B first token 1,134 ms and 43 tokens/s; Qwen3.5-4B 656 ms and 68 tokens/s; Gemma 4 E4B 434 ms and 147 tokens/s.

VRAM (`reports/llm/vram-delta.txt`): increase of `nvidia-smi` memory.used when each model is loaded alone, over a 2,108 MiB baseline (desktop applications and the reranker); the baseline moved between 1,998 and 2,108 MiB during the measurement, so each delta is uncertain by about 110 MiB. Ollama's own `size_vram` reports 375 MiB for Gemma 4 E4B, far below the measured 4,546 MiB, so it is not used.

Decision: **gemma4:e4b**. Qwen3.5-9B fails the latency budget in both full runs (first token p95 14.6 s and 16.3 s against 1.5 s). In isolation it starts in about 1.1 s, but with the 9B loaded the GPU had about 510 MiB free (7,639 of 8,151 MiB in use with the 9B loaded), and the rerun's 10-second GPU log (`reports/llm/gpu-qwen3.5-9b-rerun.csv`) shows 7.6 to 7.7 GB in use and near 100 % utilisation for the whole run. We did not isolate the cause further; the measured end-to-end latency is what the user would see on this laptop. Both remaining candidates meet the budget. Gemma 4 E4B has the best supported-sentence rate and citation precision, with grounded hits within the interval of the 9B. Qwen3.5-4B stays the fallback when VRAM is shorter (794 MiB less).

Provenance limit: the four answer runs come from four commits (`3beeed8` for the 4B, `16f92d4` for the 9B, `06641cb` for Gemma 4 E4B, `90d9d64` for the 9B rerun), each with uncommitted changes, and the text extractor changed between them. The decision rests on latency, where the gap is about tenfold; the quality differences between models (for example grounded hits 0.904 against 0.928) are within what that code drift could explain, so they are not used to rank the models. A same-commit re-run is listed in `docs/AUDIT.md` (open issues).
