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

Rule (A.2b): best recall@5 on the gold set; Qwen3-Embedding-4B only if VRAM allows next to the LLM. Not yet run: the current model is `nomic-embed-text` v1.5 with task prefixes (recall@5 0.988 hybrid, 0.988 dense).

## Local LLM

Rule (A.2b): Qwen3.5-9B unless it fails the latency budget (time to first token p95 at most 1.5 s, full answer p95 at most 6 s), measured with citation precision, abstention accuracy and PFMEA schema validity. Not yet run.
