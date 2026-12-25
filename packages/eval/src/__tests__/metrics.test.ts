import { describe, expect, it } from 'vitest';

import { type GoldQuestion } from '../gold';
import {
  MRR_AT_10,
  RECALL_AT_5,
  bootstrapMean,
  evidenceCovered,
  firstRelevantRank,
  fixed,
  formatInterval,
  hitAtK,
  isRelevantChunk,
  isRelevantDocument,
  mean,
  mulberry32,
  ndcgFirstRelevant,
  pairedDifference,
  reciprocalRank,
  summarize,
} from '../metrics';

const q: GoldQuestion = {
  id: 'Q001',
  kind: 'answerable',
  minClearance: 'low',
  category: 'direct',
  match: 'any',
  question: 'How many trials?',
  evidence: [{ doc: 'PR-QA-07', text: 'three appraisers, ten parts' }],
};

describe('relevance', () => {
  it('needs the evidence document and the passage, ignoring wrapping and case', () => {
    expect(
      isRelevantChunk(q, {
        docId: 'PR-QA-07',
        content: 'uses Three appraisers,\nten  parts and',
      }),
    ).toBe(true);
    expect(
      isRelevantChunk(q, {
        docId: 'PR-QA-08',
        content: 'three appraisers, ten parts',
      }),
    ).toBe(false);
    expect(
      isRelevantChunk(q, {
        docId: 'PR-QA-07',
        content: 'three appraisers only',
      }),
    ).toBe(false);
    expect(
      isRelevantDocument(q, { docId: 'PR-QA-07', content: 'anything' }),
    ).toBe(true);
  });

  it('ranks from 1 and returns null when nothing is relevant', () => {
    const other = { docId: 'X', content: 'x' };
    const hit = { docId: 'PR-QA-07', content: 'three appraisers, ten parts' };
    expect(firstRelevantRank(q, [other, other, hit, hit])).toBe(3);
    expect(firstRelevantRank(q, [other])).toBeNull();
    expect(firstRelevantRank(q, [])).toBeNull();
  });
});

describe('hitAtK and reciprocalRank', () => {
  it('scores ranks against k and the MRR cutoff', () => {
    expect(hitAtK(1, 1)).toBe(1);
    expect(hitAtK(5, 5)).toBe(1);
    expect(hitAtK(6, 5)).toBe(0);
    expect(hitAtK(null, 10)).toBe(0);
    expect(reciprocalRank(4)).toBe(0.25);
    expect(reciprocalRank(11)).toBe(0);
    expect(reciprocalRank(null)).toBe(0);
  });

  it('rejects invalid k', () => {
    expect(() => hitAtK(1, 0)).toThrow(RangeError);
    expect(() => hitAtK(1, 2.5)).toThrow(RangeError);
  });

  it('is monotone in k for every rank (property)', () => {
    for (const rank of [null, 1, 2, 3, 7, 10, 25]) {
      let previous = 0;
      for (let k = 1; k <= 30; k++) {
        const h = hitAtK(rank, k);
        expect(h).toBeGreaterThanOrEqual(previous);
        previous = h;
      }
    }
  });
});

describe('bootstrapMean', () => {
  it('is deterministic for a fixed seed and brackets the mean', () => {
    const values = Array.from({ length: 80 }, (_, i) => (i % 3 === 0 ? 0 : 1));
    const a = bootstrapMean(values);
    expect(bootstrapMean(values)).toEqual(a);
    expect(a.low).toBeLessThanOrEqual(a.mean);
    expect(a.high).toBeGreaterThanOrEqual(a.mean);
    expect(a.mean).toBeCloseTo(mean(values));
  });

  it('collapses to the value when all samples are equal, and is NaN on empty input', () => {
    expect(bootstrapMean([1, 1, 1])).toEqual({ mean: 1, low: 1, high: 1 });
    expect(Number.isNaN(bootstrapMean([]).low)).toBe(true);
  });

  it('keeps every interval inside [min, max] of the data (property)', () => {
    const rand = mulberry32(7);
    for (let trial = 0; trial < 50; trial++) {
      const values = Array.from({ length: 1 + Math.floor(rand() * 40) }, () =>
        rand(),
      );
      const { low, high } = bootstrapMean(values, 200, trial);
      expect(low).toBeGreaterThanOrEqual(Math.min(...values) - 1e-12);
      expect(high).toBeLessThanOrEqual(Math.max(...values) + 1e-12);
      expect(low).toBeLessThanOrEqual(high);
    }
  });
});

describe('mulberry32', () => {
  it('produces values in [0, 1) and the same stream for the same seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('summarize', () => {
  it('aggregates recall@k, MRR and document recall', () => {
    const s = summarize([
      { id: 'a', rank: 1, docRank: 1 },
      { id: 'b', rank: 4, docRank: 2 },
      { id: 'c', rank: null, docRank: 6 },
      { id: 'd', rank: null, docRank: null },
    ]);
    expect(s.questions).toBe(4);
    expect(s.recall['@1']!.mean).toBe(0.25);
    expect(s.recall['@5']!.mean).toBe(0.5);
    expect(s.mrr.mean).toBeCloseTo((1 + 0.25) / 4);
    expect(s.docRecallAt5.mean).toBe(0.5);
  });
});

describe('ndcgFirstRelevant', () => {
  it('is 1 at rank 1, 1/log2(rank+1) inside the cut-off and 0 beyond or when missing', () => {
    expect(ndcgFirstRelevant(1)).toBe(1);
    expect(ndcgFirstRelevant(3)).toBeCloseTo(0.5);
    expect(ndcgFirstRelevant(10)).toBeCloseTo(1 / Math.log2(11));
    expect(ndcgFirstRelevant(11)).toBe(0);
    expect(ndcgFirstRelevant(null)).toBe(0);
  });

  it('is part of the summary', () => {
    const s = summarize([
      { id: 'a', rank: 1, docRank: 1 },
      { id: 'b', rank: 3, docRank: 1 },
    ]);
    expect(s.ndcg!.mean).toBeCloseTo(0.75);
  });
});

describe("match 'all' (two-document questions)", () => {
  const both: GoldQuestion = {
    ...q,
    id: 'Q200',
    category: 'multi-doc',
    match: 'all',
    evidence: [
      { doc: 'PR-QA-07', text: 'three appraisers' },
      { doc: 'PR-QA-08', text: 'calibration interval' },
    ],
  };
  const a = { docId: 'PR-QA-07', content: 'Use three appraisers.' };
  const b = {
    docId: 'PR-QA-08',
    content: 'The calibration interval is one year.',
  };
  const other = { docId: 'QM-001', content: 'Unrelated.' };

  it('is found at the rank where the last evidence passage appears', () => {
    expect(firstRelevantRank(both, [a, other, other, b])).toBe(4);
    expect(firstRelevantRank(both, [b, a])).toBe(2);
  });

  it('is not found when one document is missing, even if the other ranks first', () => {
    expect(firstRelevantRank(both, [a, other, other])).toBeNull();
    expect(evidenceCovered(both, [a, other])).toBe(false);
    expect(evidenceCovered(both, [other, b, a])).toBe(true);
  });

  it('keeps any-match questions at their first relevant rank', () => {
    expect(
      firstRelevantRank({ ...both, category: 'direct', match: 'any' }, [
        other,
        b,
        a,
      ]),
    ).toBe(2);
  });

  it('applies the document-level judge per evidence document', () => {
    const docOnly = [
      { docId: 'PR-QA-08', content: 'x' },
      other,
      { docId: 'PR-QA-07', content: 'y' },
    ];
    expect(firstRelevantRank(both, docOnly, isRelevantDocument)).toBe(3);
  });
});

describe('pairedDifference', () => {
  const run = (ranks: Array<number | null>) =>
    ranks.map((rank, i) => ({ id: `Q${i}`, rank, docRank: rank }));

  it('is zero and not significant for identical runs', () => {
    const a = run([1, 2, null, 1]);
    const d = pairedDifference(a, a, MRR_AT_10);
    expect(d.mean).toBe(0);
    expect(d.ties).toBe(4);
    expect(d.significant).toBe(false);
  });

  it('counts wins and losses per question and aligns by id, not by position', () => {
    const a = run([1, 1, 3]);
    const b = [...run([2, 1, 1])].reverse();
    const d = pairedDifference(a, b, MRR_AT_10);
    expect(d).toMatchObject({ questions: 3, better: 1, worse: 1, ties: 1 });
    expect(d.mean).toBeCloseTo((0.5 + 0 - 2 / 3) / 3, 10);
  });

  it('calls a one-question edge in a large set not significant', () => {
    const a = run(Array.from({ length: 80 }, () => 1));
    const b = run([null, ...Array.from({ length: 79 }, () => 1)]);
    const d = pairedDifference(a, b, RECALL_AT_5);
    expect(d.better).toBe(1);
    expect(d.significant).toBe(false);
  });

  it('calls a consistent edge significant', () => {
    const a = run(Array.from({ length: 60 }, () => 1));
    const b = run(
      Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? null : 1)),
    );
    expect(pairedDifference(a, b, RECALL_AT_5).significant).toBe(true);
  });

  it('ignores questions only one run scored', () => {
    expect(pairedDifference(run([1, 1]), run([1]), RECALL_AT_5).questions).toBe(
      1,
    );
  });
});

describe('report number formatting', () => {
  it('prints numbers with the given digits', () => {
    expect(fixed(0.91234, 3)).toBe('0.912');
    expect(fixed(1234.6, 0)).toBe('1235');
  });

  it('prints n/a for a ratio over zero cases, saved by JSON as null', () => {
    expect(fixed(Number.NaN, 3)).toBe('n/a');
    expect(fixed(null, 3)).toBe('n/a');
    expect(fixed(undefined, 3)).toBe('n/a');
  });

  it('prints an interval, or n/a when its mean is missing', () => {
    expect(formatInterval({ mean: 0.9871, low: 0.9667, high: 1 })).toBe(
      '0.987 [0.97, 1.00]',
    );
    const empty = JSON.parse('{"mean":null,"low":null,"high":null}') as {
      mean: number;
      low: number;
      high: number;
    };
    expect(formatInterval(empty)).toBe('n/a');
  });
});
