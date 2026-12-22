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
 * - Sentence support (lexical proxy): a sentence with citations is supported
 *   when at least SUPPORT_THRESHOLD of its content words occur in the passages
 *   it cites. The gold set names one evidence passage per question, so the
 *   precision figures above are lower bounds; this proxy also credits a
 *   correct citation of another passage, and catches sentences whose words
 *   are not in the cited text.
 */
import { extractCitations, isAbstention } from '@kit/llm/prompts';

import { type GoldQuestion } from './gold';
import {
  type RetrievedChunk,
  evidenceCovered,
  isRelevantChunk,
  isRelevantDocument,
  mean,
} from './metrics';

/** Share of a sentence's content words that must occur in its cited passages. */
export const SUPPORT_THRESHOLD = 0.6;
/** Words shorter than this, and stop words, are not content words. */
const MIN_CONTENT_WORD = 3;
const STOP_WORDS = new Set(
  'the and for are but not you all any can had her was one our out has have this that with from they will what when your their which there been than then them these those into must shall should would could also each such only other more most some very'.split(
    ' ',
  ),
);

const SUFFIXES = ['ing', 'ed', 'es', 's'] as const;

/** Crude suffix stripping so "reviewed" matches "review"; keeps at least MIN_CONTENT_WORD letters. */
export function stem(word: string): string {
  if (/\d/.test(word)) return word;
  for (const suffix of SUFFIXES) {
    if (
      word.endsWith(suffix) &&
      word.length - suffix.length >= MIN_CONTENT_WORD
    )
      return word.slice(0, -suffix.length);
  }
  return word;
}

/**
 * Lower-cased, stemmed content words of a text, without punctuation, citation
 * labels or stop words. Tokens with a digit always count: numbers carry the facts.
 */
export function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\[s\d+\]/g, ' ')
    .split(/[^a-z0-9.%-]+/)
    .map((w) => w.replace(/^[.%-]+|[.%-]+$/g, ''))
    .filter(
      (w) =>
        /\d/.test(w) || (w.length >= MIN_CONTENT_WORD && !STOP_WORDS.has(w)),
    )
    .map(stem);
}

/** Sentences of an answer: split after . ! ? or a line break, list markers removed. */
export function sentences(answer: string): string[] {
  return answer
    .split(/(?<=[.!?])\s+|\n+/)
    .map((t) => t.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((t) => contentWords(t).length > 0);
}

export interface SentenceSupport {
  /** Sentences with at least one valid citation. */
  cited: number;
  /** Cited sentences whose content words are mostly in the cited passages. */
  supported: number;
  /** Sentences with content but no citation. */
  uncited: number;
}

export function sentenceSupport(
  answer: string,
  passages: RetrievedChunk[],
): SentenceSupport {
  const result: SentenceSupport = { cited: 0, supported: 0, uncited: 0 };
  for (const sentence of sentences(answer)) {
    const { cited } = extractCitations(sentence, passages.length);
    if (cited.length === 0) {
      result.uncited++;
      continue;
    }
    result.cited++;
    const source = new Set(
      contentWords(cited.map((i) => passages[i]!.content).join(' ')),
    );
    const words = contentWords(sentence);
    if (
      words.filter((w) => source.has(w)).length / words.length >=
      SUPPORT_THRESHOLD
    )
      result.supported++;
  }
  return result;
}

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
  /** Sentence-level support of the answer (zero counts for an abstention). */
  support: SentenceSupport;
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

export function scoreAnswer(
  input: ScoreInput,
): Pick<
  AnswerRecord,
  | 'abstained'
  | 'evidenceInContext'
  | 'cited'
  | 'citedPassageHits'
  | 'citedDocumentHits'
  | 'invalidCitations'
  | 'support'
> {
  const { question, answer, passages } = input;
  const abstained = isAbstention(answer);
  const { cited, invalid } = extractCitations(answer, passages.length);
  const citedPassages = abstained ? [] : cited.map((i) => passages[i]!);
  return {
    abstained,
    evidenceInContext: evidenceCovered(question, passages),
    cited: citedPassages.length,
    citedPassageHits: citedPassages.filter((p) => isRelevantChunk(question, p))
      .length,
    citedDocumentHits: citedPassages.filter((p) =>
      isRelevantDocument(question, p),
    ).length,
    invalidCitations: abstained ? 0 : invalid.length,
    support: abstained
      ? { cited: 0, supported: 0, uncited: 0 }
      : sentenceSupport(answer, passages),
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
  /** Cited sentences supported by their passages (lexical proxy), over all answered records. */
  supportedSentenceRate: number;
  /** Sentences without a citation, over all sentences of answered records. */
  uncitedSentenceRate: number;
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

/** Nearest-rank percentile; `p` is a fraction between 0 and 1 (0.95 for p95). */
export function percentile(values: number[], p: number): number {
  if (!(p >= 0 && p <= 1))
    throw new RangeError(
      `percentile expects a fraction between 0 and 1, got ${p}`,
    );
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  ]!;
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
  const sum = (rs: AnswerRecord[], f: (r: AnswerRecord) => number) =>
    rs.reduce((a, r) => a + f(r), 0);
  return {
    records: records.length,
    abstentionAccuracy: mean(
      records.map((r) => (r.abstained === !r.expectAnswer ? 1 : 0)),
    ),
    answerRate: ratio(answeredExpected.length, expected.length),
    refusalRate: ratio(
      refusable.filter((r) => r.abstained).length,
      refusable.length,
    ),
    citationPrecisionPassage: ratio(
      sum(answeredExpected, (r) => r.citedPassageHits),
      sum(answeredExpected, (r) => r.cited),
    ),
    citationPrecisionDocument: ratio(
      sum(answeredExpected, (r) => r.citedDocumentHits),
      sum(answeredExpected, (r) => r.cited),
    ),
    citationCoverage: ratio(
      answeredExpected.filter((r) => r.cited > 0).length,
      answeredExpected.length,
    ),
    groundedHitRate: ratio(
      expected.filter((r) => !r.abstained && r.citedPassageHits > 0).length,
      expected.length,
    ),
    groundedHitRateGivenEvidence: ratio(
      withEvidence.filter((r) => !r.abstained && r.citedPassageHits > 0).length,
      withEvidence.length,
    ),
    invalidCitations: sum(answered, (r) => r.invalidCitations),
    supportedSentenceRate: ratio(
      sum(answered, (r) => r.support.supported),
      sum(answered, (r) => r.support.cited),
    ),
    uncitedSentenceRate: ratio(
      sum(answered, (r) => r.support.uncited),
      sum(answered, (r) => r.support.cited + r.support.uncited),
    ),
    latencyMs: {
      retrievalP50: percentile(
        records.map((r) => r.retrievalMs),
        0.5,
      ),
      timeToFirstTokenP50: percentile(
        modelCalls.map((r) => r.timeToFirstTokenMs!),
        0.5,
      ),
      timeToFirstTokenP95: percentile(
        modelCalls.map((r) => r.timeToFirstTokenMs!),
        0.95,
      ),
      firstTokenP50: percentile(
        modelCalls.map((r) => r.firstTokenMs),
        0.5,
      ),
      firstTokenP95: percentile(
        modelCalls.map((r) => r.firstTokenMs),
        0.95,
      ),
      totalP50: percentile(
        modelCalls.map((r) => r.totalMs),
        0.5,
      ),
      totalP95: percentile(
        modelCalls.map((r) => r.totalMs),
        0.95,
      ),
    },
  };
}
