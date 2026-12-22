import { describe, expect, it } from 'vitest';

import { ABSTENTION_MESSAGE } from '@kit/llm/prompts';

import {
  type AnswerRecord,
  contentWords,
  percentile,
  scoreAnswer,
  sentenceSupport,
  sentences,
  stem,
  summarizeAnswers,
} from '../answer-metrics';
import { bootstrapSummary } from '../answer-report';
import { askers, summarizePfmea } from '../answers';
import { type GoldQuestion } from '../gold';

const q: GoldQuestion = {
  id: 'Q001',
  kind: 'answerable',
  minClearance: 'low',
  category: 'direct',
  match: 'any',
  question: 'How many appraisers?',
  evidence: [{ doc: 'PR-QA-07', text: 'three appraisers' }],
};

const passages = [
  {
    docId: 'PR-QA-07',
    content: 'The study uses three appraisers and ten parts.',
  },
  {
    docId: 'PR-QA-07',
    content: 'Results are reviewed by the quality engineer.',
  },
  { docId: 'WI-12', content: 'Torque is checked every shift.' },
];

describe('scoreAnswer', () => {
  it('counts cited passages that contain the evidence and those from an evidence document', () => {
    expect(
      scoreAnswer({
        question: q,
        expectAnswer: true,
        answer: 'Three appraisers [S1]. Review [S2]. Torque [S3][S9].',
        passages,
      }),
    ).toEqual({
      abstained: false,
      evidenceInContext: true,
      cited: 3,
      citedPassageHits: 1,
      citedDocumentHits: 2,
      invalidCitations: 1,
      // "Three appraisers" is in S1; "Review" is in S2; "Torque" is in S3 (the invalid S9 is ignored).
      support: { cited: 3, supported: 3, uncited: 0 },
    });
  });

  it('ignores citations in an abstention and flags it', () => {
    expect(
      scoreAnswer({
        question: q,
        expectAnswer: false,
        answer: ABSTENTION_MESSAGE,
        passages: passages.slice(1),
      }),
    ).toEqual({
      abstained: true,
      evidenceInContext: false,
      cited: 0,
      citedPassageHits: 0,
      citedDocumentHits: 0,
      invalidCitations: 0,
      support: { cited: 0, supported: 0, uncited: 0 },
    });
  });
});

describe('sentence support', () => {
  it('keeps content words and every number, stems them, and drops labels, stop words and short words', () => {
    expect(
      contentWords(
        'The interval is 12 months [S1], or 50 % shorter; see PR-QA-08.',
      ),
    ).toEqual(['interval', '12', 'month', '50', 'shorter', 'see', 'pr-qa-08']);
  });

  it('strips one common suffix but keeps short stems and numbers intact', () => {
    expect(
      ['reviewed', 'checking', 'boxes', 'parts', 'uses', 'is', '10s'].map(stem),
    ).toEqual(['review', 'check', 'box', 'part', 'use', 'is', '10s']);
  });

  it('splits sentences and list items', () => {
    expect(
      sentences('First point [S1]. Second one!\n- Third item [S2]\n2) Fourth'),
    ).toEqual([
      'First point [S1].',
      'Second one!',
      'Third item [S2]',
      'Fourth',
    ]);
  });

  it('marks a cited sentence supported only when most of its words are in the cited passages', () => {
    const answer =
      'The study uses three appraisers [S1]. Torque is checked by robots hourly [S1]. Torque checked every shift [S3]. Unsupported claim here.';
    expect(sentenceSupport(answer, passages)).toEqual({
      cited: 3,
      supported: 2,
      uncited: 1,
    });
  });

  it('pools the words of every passage a sentence cites', () => {
    expect(
      sentenceSupport(
        'Three appraisers and torque checked every shift [S1][S3].',
        passages,
      ),
    ).toEqual({ cited: 1, supported: 1, uncited: 0 });
  });
});

function record(overrides: Partial<AnswerRecord>): AnswerRecord {
  return {
    id: 'Q',
    kind: 'answerable',
    asker: 'low',
    expectAnswer: true,
    gatePassed: true,
    abstained: false,
    evidenceInContext: true,
    cited: 1,
    citedPassageHits: 1,
    citedDocumentHits: 1,
    invalidCitations: 0,
    support: { cited: 2, supported: 2, uncited: 0 },
    retrievalMs: 100,
    timeToFirstTokenMs: 400,
    firstTokenMs: 500,
    totalMs: 2000,
    outputTokens: 50,
    answer: 'x',
    ...overrides,
  };
}

describe('summarizeAnswers', () => {
  const records = [
    record({}),
    record({ cited: 2, citedPassageHits: 0, citedDocumentHits: 1 }),
    record({
      abstained: true,
      cited: 0,
      citedPassageHits: 0,
      citedDocumentHits: 0,
      timeToFirstTokenMs: null,
      firstTokenMs: 100,
      totalMs: 100,
    }),
    record({
      expectAnswer: false,
      abstained: true,
      cited: 0,
      citedPassageHits: 0,
      citedDocumentHits: 0,
      evidenceInContext: false,
      timeToFirstTokenMs: null,
      firstTokenMs: 90,
      totalMs: 90,
    }),
    record({
      expectAnswer: false,
      abstained: false,
      invalidCitations: 2,
      evidenceInContext: false,
      support: { cited: 1, supported: 0, uncited: 1 },
    }),
    record({
      evidenceInContext: false,
      cited: 0,
      citedPassageHits: 0,
      citedDocumentHits: 0,
      timeToFirstTokenMs: 800,
      firstTokenMs: 900,
      totalMs: 4000,
    }),
  ];
  const s = summarizeAnswers(records);

  it('scores abstention against what was possible for the asker', () => {
    // Correct: records 1, 2, 4, 6; wrong: 3 (refused an answerable one) and 5 (answered an impossible one).
    expect(s.abstentionAccuracy).toBeCloseTo(4 / 6);
    expect(s.answerRate).toBeCloseTo(3 / 4);
    expect(s.refusalRate).toBeCloseTo(1 / 2);
  });

  it('computes citation precision over answered expected records only', () => {
    // Answered expected: records 1, 2, 6 -> cited 1 + 2 + 0, passage hits 1, document hits 2.
    expect(s.citationPrecisionPassage).toBeCloseTo(1 / 3);
    expect(s.citationPrecisionDocument).toBeCloseTo(2 / 3);
    expect(s.citationCoverage).toBeCloseTo(2 / 3);
    expect(s.groundedHitRate).toBeCloseTo(1 / 4);
    // Expected with evidence in context: records 1, 2, 3 -> only record 1 cites it.
    expect(s.groundedHitRateGivenEvidence).toBeCloseTo(1 / 3);
    expect(s.invalidCitations).toBe(2);
  });

  it('pools sentence support over every answered record', () => {
    // Answered: records 1, 2, 5, 6 -> cited 2 + 2 + 1 + 2 = 7, supported 2 + 2 + 0 + 2 = 6, uncited 1 of 8 sentences.
    expect(s.supportedSentenceRate).toBeCloseTo(6 / 7);
    expect(s.uncitedSentenceRate).toBeCloseTo(1 / 8);
  });

  it('takes latency percentiles over model calls only', () => {
    expect(s.latencyMs.timeToFirstTokenP50).toBe(400);
    expect(s.latencyMs.timeToFirstTokenP95).toBe(800);
    expect(s.latencyMs.totalP95).toBe(4000);
    expect(s.latencyMs.retrievalP50).toBe(100);
  });

  it('returns NaN rates instead of dividing by zero', () => {
    const empty = summarizeAnswers([]);
    expect(empty.abstentionAccuracy).toBeNaN();
    expect(empty.citationPrecisionPassage).toBeNaN();
  });
});

describe('percentile', () => {
  it('uses the nearest-rank method', () => {
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 0.95)).toBe(5);
    expect(percentile([7], 0)).toBe(7);
    expect(percentile([], 0.5)).toBeNaN();
    expect(() => percentile([1, 2], 95)).toThrow(RangeError);
  });
});

describe('askers', () => {
  it('asks unanswerable questions as high clearance, expecting abstention', () => {
    expect(askers({ ...q, kind: 'unanswerable', evidence: [] })).toEqual([
      { asker: 'high', expectAnswer: false },
    ]);
  });

  it('adds a low-clearance asker who must be refused for medium and high evidence', () => {
    expect(askers({ ...q, kind: 'restricted', minClearance: 'high' })).toEqual([
      { asker: 'high', expectAnswer: true },
      { asker: 'low', expectAnswer: false },
    ]);
    expect(askers(q)).toEqual([{ asker: 'low', expectAnswer: true }]);
  });
});

describe('summarizePfmea', () => {
  it('weights first-pass validity by first-answer rows and excludes failed scenarios', () => {
    const base = {
      rows: 0,
      validAfterRepair: 0,
      invalidAfterRepair: 0,
      repairRequested: false,
      firstAnswerParsed: true,
      latencyMs: 1000,
    };
    const s = summarizePfmea([
      {
        ...base,
        id: 'P01',
        firstAnswerRows: 4,
        firstPassValidRate: 1,
        validAfterRepair: 4,
        latencyMs: 1000,
      },
      {
        ...base,
        id: 'P02',
        firstAnswerRows: 1,
        firstPassValidRate: 0,
        validAfterRepair: 1,
        repairRequested: true,
        latencyMs: 3000,
      },
      {
        ...base,
        id: 'P03',
        firstAnswerRows: 0,
        firstPassValidRate: 0,
        error: 'timeout',
      },
    ]);
    expect(s).toMatchObject({
      scenarios: 3,
      failedScenarios: 1,
      repairRequests: 1,
      latencyMsP50: 1000,
      latencyMsP95: 3000,
    });
    expect(s.firstPassValidRate).toBeCloseTo(4 / 5);
    expect(s.validAfterRepairRate).toBe(1);
  });
});

describe('bootstrapSummary', () => {
  it('returns the point estimate and an interval that contains it', () => {
    const records = Array.from({ length: 20 }, (_, i) =>
      record({ id: `Q${i}`, abstained: i % 4 === 0, expectAnswer: true }),
    );
    const interval = bootstrapSummary(records, (s) => s.answerRate);
    expect(interval.mean).toBeCloseTo(0.75);
    expect(interval.low).toBeLessThanOrEqual(0.75);
    expect(interval.high).toBeGreaterThanOrEqual(0.75);
    expect(interval.high).toBeLessThanOrEqual(1);
  });

  it('is degenerate when every question has the same outcome, and reproducible', () => {
    const records = Array.from({ length: 5 }, (_, i) =>
      record({ id: `Q${i}` }),
    );
    expect(bootstrapSummary(records, (s) => s.answerRate)).toEqual({
      mean: 1,
      low: 1,
      high: 1,
    });
    const mixed = [...records, record({ id: 'Q9', abstained: true })];
    expect(bootstrapSummary(mixed, (s) => s.answerRate)).toEqual(
      bootstrapSummary(mixed, (s) => s.answerRate),
    );
  });

  it('keeps both answers of a question together', () => {
    // Two questions, each asked twice; any resample has an even number of answers per question.
    const records = [
      record({ id: 'A' }),
      record({ id: 'A', expectAnswer: false, abstained: true }),
      record({ id: 'B' }),
      record({ id: 'B', expectAnswer: false, abstained: true }),
    ];
    expect(bootstrapSummary(records, (s) => s.abstentionAccuracy)).toEqual({
      mean: 1,
      low: 1,
      high: 1,
    });
  });

  it('returns NaN bounds for no records', () => {
    const empty = bootstrapSummary([], (s) => s.records);
    expect(empty.mean).toBe(0);
    expect(empty.low).toBeNaN();
  });
});
