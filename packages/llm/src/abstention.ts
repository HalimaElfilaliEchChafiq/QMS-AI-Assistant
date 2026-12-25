/**
 * Calibrated abstention (finding A.1.5).
 *
 * Decides whether retrieved passages are good enough to answer from, as a
 * probability from a logistic regression over retrieval signals. The model is
 * fitted on the gold set by `pnpm --filter @kit/eval eval:abstention` and
 * stored as data (data/abstention-model.json) with its provenance, so the
 * runtime and the evaluation use exactly the same features.
 *
 * The previous rule (answer when any dense similarity >= 0.35) is kept as
 * `similarityRuleGuard` for comparison and as the fallback when the stored model does
 * not apply (for example a reranker-based model while the reranker is down).
 */
import { z } from 'zod';

/** Scores of one retrieved passage, in the final ranking order. */
export interface RetrievalSignal {
  /** Dense cosine similarity (0 when the passage came from BM25 only). */
  similarity: number;
  /** BM25 score (0 when the passage came from the dense branch only). */
  fulltextRank: number;
  /** Cross-encoder score, when the results were reranked. */
  rerankScore?: number;
}

export const FEATURE_NAMES = [
  'topRerank',
  'rerankMargin',
  'topSimilarity',
  'topBm25',
] as const;
/** Features are computed on this many top-ranked passages, at fit time and at runtime alike. */
export const FEATURE_TOP_K = 5;
export type FeatureName = (typeof FEATURE_NAMES)[number];

/** Fixed similarity rule: answer when any dense similarity reaches the threshold. */
export const SIMILARITY_RULE_THRESHOLD = 0.35;

/**
 * Feature vector in FEATURE_NAMES order, over the first FEATURE_TOP_K passages:
 * - topRerank: cross-encoder score of the first passage (0 without reranking);
 * - rerankMargin: first minus second cross-encoder score (0 with fewer than two);
 * - topSimilarity: highest dense similarity among the passages;
 * - topBm25: ln(1 + highest BM25 score), which tames BM25's unbounded scale.
 */
export function retrievalFeatures(ranked: RetrievalSignal[]): number[] {
  const results = ranked.slice(0, FEATURE_TOP_K);
  const rerank = results
    .map((r) => r.rerankScore)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  const topRerank = rerank[0] ?? 0;
  const margin = rerank.length >= 2 ? rerank[0]! - rerank[1]! : 0;
  const topSimilarity = Math.max(0, ...results.map((r) => r.similarity));
  const topBm25 = Math.log1p(
    Math.max(0, ...results.map((r) => r.fulltextRank)),
  );
  return [topRerank, margin, topSimilarity, topBm25];
}

export function similarityRuleGuard(results: RetrievalSignal[]): boolean {
  return results.some((r) => r.similarity >= SIMILARITY_RULE_THRESHOLD);
}

export const abstentionModelSchema = z
  .object({
    version: z.literal(1),
    featureNames: z.array(z.enum(FEATURE_NAMES)).min(1),
    mean: z.array(z.number()),
    std: z.array(z.number().positive()),
    weights: z.array(z.number()),
    bias: z.number(),
    /** Answer when the probability is at least this value. */
    threshold: z.number().min(0).max(1),
    /** True when the features include cross-encoder scores. */
    requiresReranker: z.boolean(),
    /**
     * Registry id of the embedding model whose similarities the model was
     * fitted on. Similarity scales differ between embedding models, so the
     * model does not apply to searches embedded by another one.
     */
    embeddingModelId: z.string().min(1).optional(),
    provenance: z.object({
      command: z.string(),
      commit: z.string(),
      date: z.string(),
      samples: z.number().int().positive(),
      run: z.string(),
    }),
  })
  .refine(
    (m) =>
      [m.mean, m.std, m.weights].every(
        (a) => a.length === m.featureNames.length,
      ),
    {
      message: 'mean, std and weights must have one entry per feature',
    },
  );

export type AbstentionModel = z.infer<typeof abstentionModelSchema>;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Probability that the passages support a grounded answer. */
export function answerProbability(
  model: AbstentionModel,
  results: RetrievalSignal[],
): number {
  const all = retrievalFeatures(results);
  let z = model.bias;
  model.featureNames.forEach((name, i) => {
    const x = all[FEATURE_NAMES.indexOf(name)]!;
    z += model.weights[i]! * ((x - model.mean[i]!) / model.std[i]!);
  });
  return sigmoid(z);
}

export interface AbstentionDecision {
  answer: boolean;
  /** Calibrated probability, or null when the similarity rule decided. */
  probability: number | null;
  method: 'calibrated' | 'similarity-rule';
  /** Why the similarity rule decided, so callers can log a degraded guard. */
  fallback?: 'no-model' | 'no-reranker' | 'other-embedder';
}

/**
 * Answer or abstain. Uses the calibrated model when it applies to these
 * results (reranked if it needs the reranker, embedded by the model it was
 * fitted on); otherwise the fixed similarity rule, and says so.
 *
 * @param embeddingModelId registry id of the model that embedded the query,
 *   null for a lexical-only search; undefined skips the check (callers that
 *   cannot know it).
 */
export function decideAbstention(
  model: AbstentionModel | null,
  results: RetrievalSignal[],
  reranked: boolean,
  embeddingModelId?: string | null,
): AbstentionDecision {
  if (results.length === 0)
    return {
      answer: false,
      probability: model ? 0 : null,
      method: model ? 'calibrated' : 'similarity-rule',
    };
  const ruleDecision = (
    fallback: NonNullable<AbstentionDecision['fallback']>,
  ): AbstentionDecision => ({
    answer: similarityRuleGuard(results),
    probability: null,
    method: 'similarity-rule',
    fallback,
  });
  if (!model) return ruleDecision('no-model');
  if (model.requiresReranker && !reranked) return ruleDecision('no-reranker');
  if (
    model.embeddingModelId !== undefined &&
    embeddingModelId !== undefined &&
    embeddingModelId !== model.embeddingModelId
  )
    return ruleDecision('other-embedder');
  const probability = answerProbability(model, results);
  return {
    answer: probability >= model.threshold,
    probability,
    method: 'calibrated',
  };
}
