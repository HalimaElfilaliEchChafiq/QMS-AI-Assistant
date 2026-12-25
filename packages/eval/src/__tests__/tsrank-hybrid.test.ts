import { describe, expect, it } from 'vitest';

import {
  TSRANK_HYBRID_FULLTEXT_WEIGHT,
  TSRANK_HYBRID_RRF_K,
  TSRANK_HYBRID_VECTOR_WEIGHT,
  tsrankHybridFuse,
} from '../tsrank-hybrid';

const row = (id: string) => ({
  chunk_id: id,
  document_id: `doc-${id}`,
  content: `text ${id}`,
});

describe('tsrankHybridFuse', () => {
  it('scores with the weighted RRF of the original SQL', () => {
    const fused = tsrankHybridFuse([row('a'), row('b')], [row('b')], 10);
    const b = fused.find((r) => r.chunk_id === 'b')!;
    expect(b.score).toBeCloseTo(
      TSRANK_HYBRID_VECTOR_WEIGHT / (TSRANK_HYBRID_RRF_K + 2) +
        TSRANK_HYBRID_FULLTEXT_WEIGHT / (TSRANK_HYBRID_RRF_K + 1),
      12,
    );
    const a = fused.find((r) => r.chunk_id === 'a')!;
    expect(a.score).toBeCloseTo(
      TSRANK_HYBRID_VECTOR_WEIGHT / (TSRANK_HYBRID_RRF_K + 1),
      12,
    );
  });

  it('ranks a chunk found by both branches above one found by a single branch', () => {
    const fused = tsrankHybridFuse(
      [row('a'), row('b')],
      [row('c'), row('b')],
      10,
    );
    expect(fused[0]!.chunk_id).toBe('b');
  });

  it('weights the dense branch above the full-text branch at equal rank', () => {
    const fused = tsrankHybridFuse([row('dense')], [row('text')], 10);
    expect(fused.map((r) => r.chunk_id)).toEqual(['dense', 'text']);
  });

  it('keeps every chunk once and cuts to the requested count', () => {
    const fused = tsrankHybridFuse(
      [row('a'), row('b'), row('c')],
      [row('c'), row('d')],
      3,
    );
    expect(fused).toHaveLength(3);
    expect(new Set(fused.map((r) => r.chunk_id)).size).toBe(3);
  });

  it('returns the other branch unchanged in order when one branch is empty', () => {
    expect(
      tsrankHybridFuse([], [row('x'), row('y')], 10).map((r) => r.chunk_id),
    ).toEqual(['x', 'y']);
    expect(tsrankHybridFuse([], [], 10)).toEqual([]);
  });
});
