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

export function isRelevantChunk(
  question: GoldQuestion,
  chunk: RetrievedChunk,
): boolean {
  const content = normalizeText(chunk.content);
  return question.evidence.some(
    (ev) => ev.doc === chunk.docId && content.includes(normalizeText(ev.text)),
  );
}

export function isRelevantDocument(
  question: GoldQuestion,
  chunk: RetrievedChunk,
): boolean {
  return question.evidence.some((ev) => ev.doc === chunk.docId);
}

type Judge = (question: GoldQuestion, chunk: RetrievedChunk) => boolean;

function rankOf(
  question: GoldQuestion,
  ranked: RetrievedChunk[],
  judge: Judge,
): number | null {
  const index = ranked.findIndex((c) => judge(question, c));
  return index < 0 ? null : index + 1;
}

/**
 * 1-based rank at which the question counts as found, or null. With match
 * 'any' that is the first relevant result; with match 'all' it is the rank by
 * which every evidence passage has appeared (the largest of their first
 * ranks), so a two-document question is found in the top k only when both
 * documents are.
 */
export function firstRelevantRank(
  question: GoldQuestion,
  ranked: RetrievedChunk[],
  judge: Judge = isRelevantChunk,
): number | null {
  if (question.match !== 'all') return rankOf(question, ranked, judge);
  let last = 0;
  for (const ev of question.evidence) {
    const rank = rankOf({ ...question, evidence: [ev] }, ranked, judge);
    if (rank === null) return null;
    last = Math.max(last, rank);
  }
  return last;
}

/** True when the passages hold the question's evidence: one passage for match 'any', every one for 'all'. */
export function evidenceCovered(
  question: GoldQuestion,
  passages: RetrievedChunk[],
): boolean {
  return firstRelevantRank(question, passages) !== null;
}

/** Hit-rate style recall@k: 1 when a relevant result is in the top k, else 0. */
export function hitAtK(rank: number | null, k: number): number {
  if (!Number.isInteger(k) || k < 1)
    throw new RangeError(`k must be a positive integer, got ${k}`);
  return rank !== null && rank <= k ? 1 : 0;
}

export function reciprocalRank(
  rank: number | null,
  cutoff: number = MRR_CUTOFF,
): number {
  return rank !== null && rank <= cutoff ? 1 / rank : 0;
}

/** Cut-off of nDCG, as in the reranker selection rule (nDCG@10). */
export const NDCG_CUTOFF = 10;

/**
 * nDCG@k when one passage counts as the answer (the first relevant one):
 * DCG = 1 / log2(rank + 1) and the ideal DCG is 1. With several relevant
 * passages per question this is a lower bound of graded nDCG.
 */
export function ndcgFirstRelevant(
  rank: number | null,
  cutoff: number = NDCG_CUTOFF,
): number {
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

/**
 * A number for a report table. A ratio over zero cases is NaN, which JSON
 * saves as null, so both print as n/a.
 */
export function fixed(
  value: number | null | undefined,
  digits: number,
): string {
  return value == null || Number.isNaN(value) ? 'n/a' : value.toFixed(digits);
}

/** An interval for a report table: mean with digits 3, bounds with 2. */
export function formatInterval(i: Interval): string {
  return fixed(i.mean, 3) === 'n/a'
    ? 'n/a'
    : `${fixed(i.mean, 3)} [${fixed(i.low, 2)}, ${fixed(i.high, 2)}]`;
}

export const BOOTSTRAP_RESAMPLES = 2000;
export const BOOTSTRAP_SEED = 20261221;

/** Percentile bootstrap 95 % interval of the mean. */
export function bootstrapMean(
  values: number[],
  resamples = BOOTSTRAP_RESAMPLES,
  seed = BOOTSTRAP_SEED,
): Interval {
  const m = mean(values);
  if (values.length === 0)
    return { mean: m, low: Number.NaN, high: Number.NaN };
  const rand = mulberry32(seed);
  const means: number[] = [];
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < values.length; i++)
      sum += values[Math.floor(rand() * values.length)]!;
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  const at = (p: number) =>
    means[
      Math.min(
        means.length - 1,
        Math.max(0, Math.round(p * (means.length - 1))),
      )
    ]!;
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
  for (const k of RECALL_KS)
    recall[`@${k}`] = bootstrapMean(outcomes.map((o) => hitAtK(o.rank, k)));
  return {
    questions: outcomes.length,
    recall,
    docRecallAt5: bootstrapMean(outcomes.map((o) => hitAtK(o.docRank, 5))),
    mrr: bootstrapMean(outcomes.map((o) => reciprocalRank(o.rank))),
    ndcg: bootstrapMean(outcomes.map((o) => ndcgFirstRelevant(o.rank))),
  };
}

/** Per-question score used in a paired comparison. */
export type OutcomeMetric = (o: QuestionOutcome) => number;
export const RECALL_AT_5: OutcomeMetric = (o) => hitAtK(o.rank, 5);
export const MRR_AT_10: OutcomeMetric = (o) => reciprocalRank(o.rank);

export interface PairedDifference extends Interval {
  questions: number;
  /** Questions where a scores higher, lower, or the same as b. */
  better: number;
  worse: number;
  ties: number;
  /** True when the 95 % interval of the difference excludes zero. */
  significant: boolean;
}

/**
 * Paired bootstrap of metric(a) - metric(b) over the questions both runs
 * scored: questions are resampled together, so the interval reflects the
 * difference between two models on the same questions rather than the
 * spread of each model's own score.
 */
export function pairedDifference(
  a: QuestionOutcome[],
  b: QuestionOutcome[],
  metric: OutcomeMetric,
): PairedDifference {
  const byId = new Map(b.map((o) => [o.id, o]));
  const diffs = a
    .filter((o) => byId.has(o.id))
    .map((o) => metric(o) - metric(byId.get(o.id)!));
  const interval = bootstrapMean(diffs);
  return {
    ...interval,
    questions: diffs.length,
    better: diffs.filter((d) => d > 0).length,
    worse: diffs.filter((d) => d < 0).length,
    ties: diffs.filter((d) => d === 0).length,
    significant: diffs.length > 0 && (interval.low > 0 || interval.high < 0),
  };
}
