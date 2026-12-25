# 0013. Embeddings: BGE-M3, stored at any registered dimension

Date: 2026-12-22. Status: accepted.

## Context
The model choice needed an embedding bake-off between Qwen3-Embedding-0.6B, BGE-M3 and EmbeddingGemma, with the model in use (nomic-embed-text v1.5 with its task prefixes, ADR 0003) as the baseline. The rule, written before the run: best recall@5 on the gold set, then MRR@10, among models with a permissive licence that fit in VRAM next to the LLM (Gemma 4 E4B, 4,546 MiB) and the reranker (about 1,200 MiB) on the 8 GB RTX 5060 Laptop GPU.

The chunk table stored vectors in a `vector(768)` column. Two candidates produce 1,024 dimensions, so the bake-off ran in memory (same chunks, exact cosine, clearance filter) to compare them before any schema change.

## Options considered
| Model | Licence | Recall@5 | MRR@10 | Index chunks/s | VRAM |
|---|---|---|---|---|---|
| nomic-embed-text v1.5 (prefixed) | Apache-2.0 | 0.988 [0.96, 1.00] | 0.919 [0.87, 0.96] | 69.6 | 470 MiB |
| Qwen3-Embedding-0.6B | Apache-2.0 | 0.976 [0.94, 1.00] | 0.868 [0.81, 0.93] | 50.8 | 1,283 MiB |
| BGE-M3 | MIT | 1.000 [1.00, 1.00] | 0.947 [0.91, 0.98] | 46.8 | 812 MiB |
| EmbeddingGemma-300m | Gemma Terms of Use | 0.988 [0.96, 1.00] | 0.915 [0.87, 0.96] | 59.4 | 805 MiB |

Source: `reports/embeddings.md` (commit `a40569d`), 83 scored questions, 95 % bootstrap intervals. Qwen3-Embedding-4B was not run: it would not fit next to the LLM and the reranker.

For storage of more than one dimension, three designs were considered:
1. One column per dimension (`embedding_768`, `embedding_1024`): one plain index per column, but every new dimension is a migration and every function names the column.
2. A table per model: clean, but the RLS cascade, the BM25 index and the chunk lifecycle would be duplicated.
3. A dimension-free `vector` column with one partial HNSW expression index per dimension (`(embedding::vector(1024)) ... where vector_dims(embedding) = 1024`), the approach the pgvector README documents for mixed dimensions (FAQ section of github.com/pgvector/pgvector, read 2026-12-22).

## Decision
- BGE-M3 (`BAAI/bge-m3`, MIT), served by Ollama as `bge-m3`, no instruction prefix (model card). It is first on both criteria of the rule; the margin over nomic is one question at recall@5 and the intervals overlap.
- Design 3, in migration `20261222000100_embedding_any_dimension.sql`. `search_chunks_vector` keeps its signature and stays `security invoker`; it builds its query with the dimension as a literal, so the planner can match the partial index, and raises an error (SQLSTATE 22000) when the query vector's dimension differs from the model's registry entry. The registry trigger already rejects stored vectors of the wrong dimension.
- A fresh database activates `ollama/bge-m3` directly; a database with stored vectors gets a re-index job (ADR 0003), and queries use the old model until it completes.

## Consequences
- End to end through the database (HNSW, RLS, reranker), the application's retrieval path moves from recall@5 0.988 and MRR@10 0.947 to 1.000 and 0.959 [0.92, 0.99] (`reports/model_selection.md`); dense retrieval through HNSW matches the exact in-memory result.
- Indexing is 33 % slower (46.8 against 69.6 chunks/s) and the embedder takes 342 MiB more VRAM. Measured with Gemma 4 E4B, BGE-M3 and the reranker loaded at once, plus the desktop: 7,517 of 8,151 MiB in use, about 630 MiB free (`reports/llm/vram-stack.txt`); the answer evaluation ran in that configuration without running out of memory.
- CI pulls `bge-m3` (1.2 GB, against 274 MB for nomic) in the integration job on every run; the model is not cached between runs.
- A new dimension needs one `create index` statement; without it, searches at that dimension are correct but scan sequentially.
- BGE-M3 can also produce sparse lexical weights; they are not used, because BM25 in SQL (ADR 0006) already gives the lexical branch.
- Tests: pgTAP covers 1,024-d search under RLS, exclusion of another 1,024-d model's chunks, the dimension-mismatch error, a NULL vector, and the function's own use of the 1,024-d index (per-transaction index scan counter, as a low user); the integration test re-indexes the corpus from 1,024 to 768 dimensions and back.
- Review fixes (migration `20261222000200_vector_search_review_fixes.sql`): a NULL query vector returns no dense rows instead of a syntax error; `HybridSearch` checks the size of the query vector against the registry and falls back to lexical search, so the database's mismatch error is never what a user sees; the calibrated abstention model is bound to the embedding model it was fitted on, and a fit is shipped for both BGE-M3 and nomic (ADR 0008 amendment); a database that keeps nomic gets a notice with the switch command.

## Amendment, 2026-12-22: 173-question gold set
The bake-off was re-run on the 173-question gold set (153 scored, commit `ecf9ce6`, `reports/embeddings.md`). The decision stands, now with a clearer margin. BGE-M3 reached recall@5 0.974 [0.95, 0.99] and MRR@10 0.868 [0.83, 0.91]. The other models reached:
- nomic: 0.935 and 0.834;
- Qwen3-Embedding-0.6B: 0.922 and 0.814;
- EmbeddingGemma: 0.967 and 0.870.

The paired recall@5 difference against nomic is +0.039 [+0.007, +0.078], and against Qwen3-Embedding it is +0.052 [+0.013, +0.092]. Both intervals exclude zero. EmbeddingGemma ties BGE-M3 and remains excluded by its licence.

Since commit `3b4b4ed` the application embeds queries on the CPU (`EMBEDDING_DEVICE=cpu`), so BGE-M3 no longer takes GPU memory at run time. With every model loaded, 2,350 MiB of the GPU stay free (`reports/vram/stack-after.json`). The "about 630 MiB free" figure above describes the configuration before that change. Current numbers: `reports/model_selection.md`.
