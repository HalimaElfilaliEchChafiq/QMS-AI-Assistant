/**
 * The original hybrid search, replayed in TypeScript so the baseline can be
 * measured on the current gold set. It mirrors public.search_chunks_hybrid as
 * first shipped (supabase/migrations/20250621050000_hybrid_search_functions.sql):
 * 2 x matchCount dense results above a 0.3 cosine similarity and 2 x matchCount
 * ts_rank_cd results, fused with weighted Reciprocal Rank Fusion
 * (0.6 / (60 + dense rank) + 0.4 / (60 + full-text rank)). Later migrations
 * replaced the full-text branch with BM25, so the SQL itself no longer exists.
 */
export const LEGACY_RRF_K = 60;
export const LEGACY_VECTOR_WEIGHT = 0.6;
export const LEGACY_FULLTEXT_WEIGHT = 0.4;
export const LEGACY_SIMILARITY_THRESHOLD = 0.3;
/** Each branch fetched twice the requested count, as in the original SQL. */
export const LEGACY_BRANCH_FACTOR = 2;

export interface LegacyRow {
  chunk_id: string;
  document_id: string;
  content: string;
}

export interface LegacyFused extends LegacyRow {
  score: number;
}

/**
 * Fuse two ranked lists (best first) the way the original SQL did. Ties keep
 * the order of first appearance, dense before full-text, so the result is
 * deterministic.
 */
export function legacyHybridFuse(
  dense: LegacyRow[],
  fulltext: LegacyRow[],
  matchCount: number,
): LegacyFused[] {
  const merged = new Map<string, LegacyFused>();
  const add = (rows: LegacyRow[], weight: number) => {
    rows.forEach((row, index) => {
      const contribution = weight / (LEGACY_RRF_K + index + 1);
      const existing = merged.get(row.chunk_id);
      if (existing) existing.score += contribution;
      else merged.set(row.chunk_id, { ...row, score: contribution });
    });
  };
  add(dense, LEGACY_VECTOR_WEIGHT);
  add(fulltext, LEGACY_FULLTEXT_WEIGHT);
  return [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, matchCount);
}
