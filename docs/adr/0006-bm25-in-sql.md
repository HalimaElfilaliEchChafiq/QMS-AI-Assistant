# 0006. BM25 lexical search implemented in SQL

Date: 2026-12-21. Status: accepted.

## Context
The README claimed "dense + BM25 with RRF", but the lexical branch used `ts_rank_cd` (cover density) with `websearch_to_tsquery`, which joins every query word with AND. On the gold set (97 questions, `reports/eval.md`, run `baseline`) the lexical branch alone reached recall@5 = 0.289: a natural-language question matched a chunk only when every one of its words was in that chunk.

## Options considered
1. ParadeDB `pg_search` (Tantivy BM25). Real BM25, fast, but not part of the Supabase Postgres image; it would need a custom database image, which breaks `supabase start` for anyone cloning the project.
2. BM25 maintained by the application (an inverted index in TypeScript). Duplicates the data and bypasses row-level security.
3. Sparse vectors from BGE-M3. Learned lexical weights, not BM25; depends on the embedding bake-off (phase 3, later).
4. Okapi BM25 in SQL over the existing english `tsvector`. Chosen.

## Decision
- `search_chunks_bm25(search_query, match_count, k1 = 1.2, b = 0.75)` (migration `20261221000400_bm25.sql`): query terms are the stemmed lexemes of `to_tsvector('english', query)` combined with OR; `tf` comes from tsvector positions; document length is a stored generated column `token_count`; idf is Lucene's non-negative variant `ln(1 + (N - df + 0.5) / (df + 0.5))`.
- The function is `SECURITY INVOKER`. N, df and avgdl are computed over the chunks the caller can read, so term statistics cannot reveal anything about documents above the caller's clearance. A pgTAP test checks that the score differs between a low and a high user exactly as the formula predicts.
- Candidate filtering uses a GIN index on `tsvector_to_array(tsv)` with array operators, so no tsquery string is ever built from user input.
- `search_chunks_hybrid` fuses dense and BM25 ranks with weighted RRF (k = 60). `HybridSearch` falls back to BM25 when no embedder is available. `search_chunks_fulltext` is kept, documented as legacy, for the evaluation baseline.

## Consequences
- Lexical recall@5 went from 0.289 to 0.988 and hybrid MRR@10 from 0.817 to 0.864 (recall@1 0.699 to 0.783). The gold questions were written by the same author as the corpus, which favours lexical overlap; BM25 alone (MRR@10 0.888) currently beats hybrid, so the dense branch is the next thing to improve.
- Performance: two plan problems were found by benchmarking and fixed before release (an inlined correlated `df` subquery and a join-back on underestimated CTEs, both quadratic; more than 2 minutes for 2,000 chunks). The final shape is linear in the number of candidate chunks: about 30 ms at 2,000, 160–210 ms at 20,000 and 0.9 s at 100,000 chunks in the worst case where every chunk matches every term (`scripts/bench_bm25.sql`, `docs/PERFORMANCE.md`). Beyond about 100,000 chunks, `pg_search` or a sparse-vector index should replace it.
- Wrapping the RLS helper calls in `(select ...)` was measured and made no difference (248 ms against 245 ms at 20,000 chunks), so the policies were left unchanged.
- Text-search configuration is still `english` for every chunk; the corpus is English-only (finding A.1b.11).
