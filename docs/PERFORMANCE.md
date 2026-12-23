# Performance

Hardware for every number below unless stated otherwise: Intel Core i7-13620H (10 cores, 16 threads), 32 GB DDR5, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47), Windows 11 Home, Docker Desktop (WSL2), local Supabase (PostgreSQL 17, pgvector 0.8.2). Power mode: AC power; the GIGABYTE performance-mode setting was not recorded for these runs.

## Lexical search: BM25 in SQL

Command: `docker exec -i supabase_db_qms-ai-assistant psql -qU postgres -v n=<chunks> < scripts/bench_bm25.sql` (synthetic chunks in a rolled-back transaction; every chunk matches every query term, which is the worst case; the query runs as an authenticated low-clearance user, so row-level security is included). Date 2026-12-21, base commit `5c26137` plus the BM25 migration.

| Chunks | First BM25 implementation | Final BM25 (cold / warm) | Legacy ts_rank_cd |
|---:|---:|---:|---:|
| 2,000 | more than 120 s (cancelled) | 27 ms / 32 ms | 3 ms |
| 20,000 | not run | 212 ms / 163 ms | 6 ms |
| 100,000 | not run | 905 ms / 897 ms | 26 ms |

The first implementation was quadratic in two places (see ADR 0006). `ts_rank_cd` is faster because AND semantics return almost nothing for natural-language questions (recall@5 = 0.289 on the gold set); it is not a usable alternative.

## Retrieval latency in the evaluation

From `reports/eval.md`, end-to-end through PostgREST from Node, query embedding included for the dense, hybrid and rerank modes.

Current configuration (run `bge-m3`, commit `7941e7b`: 169 clause chunks, BGE-M3 embeddings, bge-reranker-v2-m3 over 30 candidates):

| Mode | p50 ms | p95 ms |
|---|---:|---:|
| hybrid + reranker (the application's path) | 199 | 313 |
| hybrid (dense + BM25) | 95 | 125 |
| dense only | 74 | 106 |
| BM25 only | 16 | 25 |

Historical baseline (run `baseline`, 52 paragraph chunks, Ollama `nomic-embed-text` without task prefixes, before BM25):

| Mode | p50 ms | p95 ms |
|---|---:|---:|
| hybrid (dense + BM25) | 85 | 115 |
| dense only | 60 | 76 |
| BM25 only | 16 | 32 |
| ts_rank_cd (legacy) | 15 | 24 |

Answer latency with the selected model (`qualitypilot/gemma4-e4b-text`) on the full gold set, idle machine: time to first token p95 1.29 s (retrieval plus model, as the user waits), full answer p95 2.38 s (`reports/eval/answers-gemma4-e4b-text.json`, commit `9ac00c8`, listed in `docs/RESULTS.md`). An earlier run that overlapped CPU-heavy test runs measured 1.56 s, because the embedder runs on the CPU: benchmarks must run on an otherwise idle machine. Reranker latency per candidate count: `reports/model_selection.md`. Embedding throughput per model on the GPU: `reports/embeddings.md`. Not yet measured: CPU against GPU embedding throughput.
