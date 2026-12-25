/**
 * Threshold hybrid search with cover-density ranking, a common PostgreSQL
 * pattern kept as a retrieval baseline: 2 x matchCount dense results above a
 * 0.3 cosine similarity and 2 x matchCount ts_rank_cd results (AND semantics),
 * fused with weighted Reciprocal Rank Fusion
 * (0.6 / (60 + dense rank) + 0.4 / (60 + full-text rank)). It is computed here
 * from the dense and ts_rank_cd search functions, so the evaluation measures
 * what BM25, the tuned fusion and the reranker add over it.
 */
export const TSRANK_HYBRID_RRF_K = 60;
export const TSRANK_HYBRID_VECTOR_WEIGHT = 0.6;
export const TSRANK_HYBRID_FULLTEXT_WEIGHT = 0.4;
export const TSRANK_HYBRID_SIMILARITY_THRESHOLD = 0.3;
/** Each branch fetches twice the requested count. */
export const TSRANK_HYBRID_BRANCH_FACTOR = 2;

export interface TsrankHybridRow {
  chunk_id: string;
  document_id: string;
  content: string;
}

export interface TsrankHybridFused extends TsrankHybridRow {
  score: number;
}

/**
 * Fuse two ranked lists (best first) with weighted RRF. Ties keep
 * the order of first appearance, dense before full-text, so the result is
 * deterministic.
 */
export function tsrankHybridFuse(
  dense: TsrankHybridRow[],
  fulltext: TsrankHybridRow[],
  matchCount: number,
): TsrankHybridFused[] {
  const merged = new Map<string, TsrankHybridFused>();
  const add = (rows: TsrankHybridRow[], weight: number) => {
    rows.forEach((row, index) => {
      const contribution = weight / (TSRANK_HYBRID_RRF_K + index + 1);
      const existing = merged.get(row.chunk_id);
      if (existing) existing.score += contribution;
      else merged.set(row.chunk_id, { ...row, score: contribution });
    });
  };
  add(dense, TSRANK_HYBRID_VECTOR_WEIGHT);
  add(fulltext, TSRANK_HYBRID_FULLTEXT_WEIGHT);
  return [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, matchCount);
}
