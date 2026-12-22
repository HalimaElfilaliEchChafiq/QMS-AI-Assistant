/**
 * Answer metrics. Pure functions over one answer and the passages it was given.
 *
 * - Abstention is correct when the model refused exactly when no grounded
 *   answer was possible for the asker (unanswerable question, or evidence
 *   above the asker's clearance).
 * - Citation precision: share of cited passages that support the question,
 *   at passage level (the passage contains the gold evidence) and at document
 *   level (the passage belongs to an evidence document).
 * - Grounded hit: an expected answer cites at least one passage containing
 *   the gold evidence.
 */
import { extractCitations, isAbstention } from '@kit/llm/prompts';

import { type GoldQuestion } from './gold';
import { type RetrievedChunk, isRelevantChunk, isRelevantDocument, mean } from './metrics';

export interface AnswerRecord {
  id: string;
  kind: GoldQuestion['kind'];
  asker: string;
  /** A grounded answer was possible for this asker. */
  expectAnswer: boolean;
  /** Calibrated abstention let the question through to the model. */
  gatePassed: boolean;
  abstained: boolean;
  /** Some passage in the prompt contained the gold evidence. */
  evidenceInContext: boolean;
  cited: number;
  citedPassageHits: number;
  citedDocumentHits: number;
  invalidCitations: number;
  retrievalMs: number;
  /** Model time to first token; null when the model was not called. */
  timeToFirstTokenMs: number | null;
  /** Retrieval plus model time to first token, as the user waits for it. */
  firstTokenMs: number;
  totalMs: number;
  outputTokens: number | null;
  answer: string;
}

export interface ScoreInput {
  question: GoldQuestion;
  expectAnswer: boolean;
  answer: string;
  /** Passages in prompt order; citation [S1] is index 0. */
  passages: RetrievedChunk[];
}

export function scoreAnswer(input: ScoreInput): Pick<
  AnswerRecord,
  'abstained' | 'evidenceInContext' | 'cited' | 'citedPassageHits' | 'citedDocumentHits' | 'invalidCitations'
> {
  const { question, answer, passages } = input;
  const abstained = isAbstention(answer);
  const { cited, invalid } = extractCitations(answer, passages.length);
  const citedPassages = abstained ? [] : cited.map((i) => passages[i]!);
  return {
    abstained,
    evidenceInContext: passages.some((p) => isRelevantChunk(question, p)),
    cited: citedPassages.length,
    citedPassageHits: citedPassages.filter((p) => isRelevantChunk(question, p)).length,
    citedDocumentHits: citedPassages.filter((p) => isRelevantDocument(question, p)).length,
    invalidCitations: abstained ? 0 : invalid.length,
  };
}

export interface AnswerSummary {
  records: number;
  /** Share of records where the model abstained exactly when it should. */
  abstentionAccuracy: number;
  /** Expected answers that were answered (not abstained). */
  answerRate: number;
  /** Records without a possible answer that were refused. */
  refusalRate: number;
  citationPrecisionPassage: number;
  citationPrecisionDocument: number;
  /** Answered expected records with at least one valid citation. */
  citationCoverage: number;
  /** Expected records whose answer cites a passage containing the evidence. */
  groundedHitRate: number;
  /** Same, among expected records whose prompt contained the evidence (isolates the model from retrieval). */
  groundedHitRateGivenEvidence: number;
  invalidCitations: number;
  latencyMs: {
    retrievalP50: number;
    timeToFirstTokenP50: number;
    timeToFirstTokenP95: number;
    firstTokenP50: number;
    firstTokenP95: number;
    totalP50: number;
    totalP95: number;
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

function ratio(num: number, den: number): number {
  return den === 0 ? Number.NaN : num / den;
}

export function summarizeAnswers(records: AnswerRecord[]): AnswerSummary {
  const expected = records.filter((r) => r.expectAnswer);
  const refusable = records.filter((r) => !r.expectAnswer);
  const answeredExpected = expected.filter((r) => !r.abstained);
  const answered = records.filter((r) => !r.abstained);
  const modelCalls = records.filter((r) => r.timeToFirstTokenMs !== null);
  const withEvidence = expected.filter((r) => r.evidenceInContext);
  const sum = (rs: AnswerRecord[], f: (r: AnswerRecord) => number) => rs.reduce((a, r) => a + f(r), 0);
  return {
    records: records.length,
    abstentionAccuracy: mean(records.map((r) => (r.abstained === !r.expectAnswer ? 1 : 0))),
    answerRate: ratio(answeredExpected.length, expected.length),
    refusalRate: ratio(refusable.filter((r) => r.abstained).length, refusable.length),
    citationPrecisionPassage: ratio(sum(answeredExpected, (r) => r.citedPassageHits), sum(answeredExpected, (r) => r.cited)),
    citationPrecisionDocument: ratio(sum(answeredExpected, (r) => r.citedDocumentHits), sum(answeredExpected, (r) => r.cited)),
    citationCoverage: ratio(answeredExpected.filter((r) => r.cited > 0).length, answeredExpected.length),
    groundedHitRate: ratio(expected.filter((r) => !r.abstained && r.citedPassageHits > 0).length, expected.length),
    groundedHitRateGivenEvidence: ratio(withEvidence.filter((r) => !r.abstained && r.citedPassageHits > 0).length, withEvidence.length),
    invalidCitations: sum(answered, (r) => r.invalidCitations),
    latencyMs: {
      retrievalP50: percentile(records.map((r) => r.retrievalMs), 0.5),
      timeToFirstTokenP50: percentile(modelCalls.map((r) => r.timeToFirstTokenMs!), 0.5),
      timeToFirstTokenP95: percentile(modelCalls.map((r) => r.timeToFirstTokenMs!), 0.95),
      firstTokenP50: percentile(modelCalls.map((r) => r.firstTokenMs), 0.5),
      firstTokenP95: percentile(modelCalls.map((r) => r.firstTokenMs), 0.95),
      totalP50: percentile(modelCalls.map((r) => r.totalMs), 0.5),
      totalP95: percentile(modelCalls.map((r) => r.totalMs), 0.95),
    },
  };
}
