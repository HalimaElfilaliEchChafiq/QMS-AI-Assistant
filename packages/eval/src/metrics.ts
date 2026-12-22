/**
 * Retrieval metrics. Pure functions; the runner feeds them ranked results.
 *
 * A retrieved chunk is relevant to a question when it belongs to one of the
 * question's evidence documents and contains that evidence text
 * (whitespace- and case-normalised). Document-level variants only require the
 * evidence document.
 */
import { type GoldQuestion, normalizeText } from './gold';

export interface RetrievedChunk {
  docId: string;
  content: string;
}

export const RECALL_KS = [1, 3, 5, 10] as const;
export const MRR_CUTOFF = 10;

export function isRelevantChunk(question: GoldQuestion, chunk: RetrievedChunk): boolean {
  const content = normalizeText(chunk.content);
  return question.evidence.some((ev) => ev.doc === chunk.docId && content.includes(normalizeText(ev.text)));
}

export function isRelevantDocument(question: GoldQuestion, chunk: RetrievedChunk): boolean {
  return question.evidence.some((ev) => ev.doc === chunk.docId);
}

type Judge = (question: GoldQuestion, chunk: RetrievedChunk) => boolean;

/** 1-based rank of the first relevant result, or null when none is relevant. */
export function firstRelevantRank(question: GoldQuestion, ranked: RetrievedChunk[], judge: Judge = isRelevantChunk): number | null {
  const index = ranked.findIndex((c) => judge(question, c));
  return index < 0 ? null : index + 1;
}

/** Hit-rate style recall@k: 1 when a relevant result is in the top k, else 0. */
export function hitAtK(rank: number | null, k: number): number {
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`k must be a positive integer, got ${k}`);
  return rank !== null && rank <= k ? 1 : 0;
}

export function reciprocalRank(rank: number | null, cutoff: number = MRR_CUTOFF): number {
  return rank !== null && rank <= cutoff ? 1 / rank : 0;
}

/** Cut-off of nDCG, as in the reranker selection rule (nDCG@10). */
export const NDCG_CUTOFF = 10;

/**
 * nDCG@k when one passage counts as the answer (the first relevant one):
 * DCG = 1 / log2(rank + 1) and the ideal DCG is 1. With several relevant
 * passages per question this is a lower bound of graded nDCG.
 */
export function ndcgFirstRelevant(rank: number | null, cutoff: number = NDCG_CUTOFF): number {
  return rank !== null && rank <= cutoff ? 1 / Math.log2(rank + 1) : 0;
}

export function mean(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Deterministic PRNG (mulberry32) so bootstrap intervals are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Interval {
  mean: number;
  low: number;
  high: number;
}

export const BOOTSTRAP_RESAMPLES = 2000;
export const BOOTSTRAP_SEED = 20261221;

/** Percentile bootstrap 95 % interval of the mean. */
export function bootstrapMean(values: number[], resamples = BOOTSTRAP_RESAMPLES, seed = BOOTSTRAP_SEED): Interval {
  const m = mean(values);
  if (values.length === 0) return { mean: m, low: Number.NaN, high: Number.NaN };
  const rand = mulberry32(seed);
  const means: number[] = [];
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) sum += values[Math.floor(rand() * values.length)]!;
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  const at = (p: number) => means[Math.min(means.length - 1, Math.max(0, Math.round(p * (means.length - 1))))]!;
  return { mean: m, low: at(0.025), high: at(0.975) };
}

export interface QuestionOutcome {
  id: string;
  rank: number | null;
  docRank: number | null;
}

export interface RetrievalSummary {
  questions: number;
  recall: Record<string, Interval>;
  docRecallAt5: Interval;
  mrr: Interval;
  /** Absent in run files saved before it was added; the report recomputes it from the outcomes. */
  ndcg?: Interval;
}

export function summarize(outcomes: QuestionOutcome[]): RetrievalSummary {
  const recall: Record<string, Interval> = {};
  for (const k of RECALL_KS) recall[`@${k}`] = bootstrapMean(outcomes.map((o) => hitAtK(o.rank, k)));
  return {
    questions: outcomes.length,
    recall,
    docRecallAt5: bootstrapMean(outcomes.map((o) => hitAtK(o.docRank, 5))),
    mrr: bootstrapMean(outcomes.map((o) => reciprocalRank(o.rank))),
    ndcg: bootstrapMean(outcomes.map((o) => ndcgFirstRelevant(o.rank))),
  };
}
