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

From `reports/eval.md` (52 chunks, end-to-end through PostgREST from Node, including query embedding with Ollama `nomic-embed-text` for the dense and hybrid modes):

| Mode | p50 ms | p95 ms |
|---|---:|---:|
| hybrid (dense + BM25) | 85 | 115 |
| dense only | 60 | 76 |
| BM25 only | 16 | 32 |
| ts_rank_cd (legacy) | 15 | 24 |

Not yet measured: CPU vs GPU embedding throughput, reranker latency, time to first token and full-answer latency (phase 3 and 4 work, scorecard in CLAUDE.md A.1c).
