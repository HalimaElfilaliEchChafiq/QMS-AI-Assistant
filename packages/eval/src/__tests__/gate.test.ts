import { describe, expect, it } from 'vitest';

import { type EvalGate, gateFailures } from '../gate';
import type { ModeResult, RetrievalRun } from '../retrieval';

const gate: EvalGate = { mode: 'hybrid', minRecallAt5: 0.9, minMrrAt10: 0.8 };

function mode(recall5: number, mrr: number, leakedQueries = 0): ModeResult {
  const interval = (m: number) => ({ mean: m, low: m, high: m });
  return {
    summary: { n: 10, recall: { '@5': interval(recall5) }, mrr: interval(mrr) },
    bySubset: {},
    latencyMs: { p50: 1, p95: 2 },
    leakage: { queries: 10, leakedQueries, leakedChunks: leakedQueries },
    unanswerableTopScores: [],
    outcomes: [],
  } as unknown as ModeResult;
}

function run(modes: RetrievalRun['modes']): RetrievalRun {
  return {
    label: 'ci-subset',
    chunker: 'clause',
    embeddingModel: 'm',
    corpus: { documents: 1, chunks: 1, ingestSeconds: 0 },
    questions: { scored: 10, unanswerable: 0, unreachable: [] },
    modes,
  };
}

describe('gateFailures', () => {
  it('passes at the floors exactly', () => {
    expect(gateFailures(run({ hybrid: mode(0.9, 0.8) }), gate)).toEqual([]);
  });

  it('reports each quality floor that is missed', () => {
    expect(gateFailures(run({ hybrid: mode(0.89, 0.79) }), gate)).toEqual([
      'hybrid: recall@5 0.890 below 0.9',
      'hybrid: MRR@10 0.790 below 0.8',
    ]);
  });

  it('fails on leakage in any mode, not only the gated one', () => {
    expect(
      gateFailures(run({ hybrid: mode(1, 1), bm25: mode(1, 1, 2) }), gate),
    ).toEqual([
      "bm25: 2 of 10 queries returned chunks above the asker's clearance",
    ]);
  });

  it('fails when the gated mode was not measured', () => {
    expect(gateFailures(run({ bm25: mode(1, 1) }), gate)).toEqual([
      'hybrid: mode was not measured',
    ]);
  });

  it('treats a missing or NaN metric as a failure', () => {
    expect(gateFailures(run({ hybrid: mode(Number.NaN, 1) }), gate)).toEqual([
      'hybrid: recall@5 NaN below 0.9',
    ]);
  });
});
