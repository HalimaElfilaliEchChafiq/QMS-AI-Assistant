import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import {
  type BakeoffResult,
  CANDIDATES,
  type IndexedChunk,
  compareWithWinner,
  cosine,
  describeComparison,
  rankChunks,
  renderBakeoffMarkdown,
  ruleWinner,
  runEmbeddingBakeoff,
} from '../embedding-bakeoff';
import { loadGoldSet } from '../gold';
import { summarize } from '../metrics';

describe('cosine and rankChunks', () => {
  it('computes cosine similarity, with 0 for a zero vector', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });

  it('never ranks a chunk above the clearance, whatever its similarity', () => {
    const chunks: IndexedChunk[] = [
      { docId: 'H', content: 'secret', criticality: 'high', vector: [1, 0] },
      { docId: 'L', content: 'public', criticality: 'low', vector: [0.5, 0.5] },
    ];
    expect(rankChunks([1, 0], chunks, 'low').map((c) => c.docId)).toEqual([
      'L',
    ]);
    expect(rankChunks([1, 0], chunks, 'high').map((c) => c.docId)).toEqual([
      'H',
      'L',
    ]);
  });
});

describe('runEmbeddingBakeoff', () => {
  it('scores every answerable gold question with a deterministic fake embedder', async () => {
    const corpus = loadCorpus();
    const gold = loadGoldSet();
    // Bag-of-letters vectors: crude but deterministic, enough to exercise the pipeline.
    const vec = (t: string) =>
      Array.from(
        { length: 26 },
        (_, i) =>
          (
            t
              .toLowerCase()
              .match(new RegExp(String.fromCharCode(97 + i), 'g')) ?? []
          ).length,
      );
    const makeEmbedder = () => ({
      embedQuery: async (t: string) => vec(t),
      embedDocuments: async (ts: string[]) => ts.map(vec),
    });
    const result = await runEmbeddingBakeoff(corpus, gold, CANDIDATES[0]!, {
      ollamaUrl: 'unused',
      makeEmbedder,
    });
    expect(result.outcomes).toHaveLength(
      gold.questions.filter((q) => q.kind !== 'unanswerable').length,
    );
    expect(result.chunks).toBeGreaterThan(100);
    expect(result.summary.recall['@10']!.mean).toBeGreaterThanOrEqual(
      result.summary.recall['@1']!.mean,
    );
  });

  it('declares the prompt formats from the model cards', () => {
    expect(CANDIDATES.map((c) => c.label)).toEqual([
      'nomic-embed-text-v1.5',
      'qwen3-embedding-0.6b',
      'bge-m3',
      'embeddinggemma-300m',
    ]);
    expect(
      CANDIDATES.find((c) => c.label === 'qwen3-embedding-0.6b')!.queryPrefix,
    ).toMatch(/^Instruct: .+\nQuery:$/);
    expect(
      CANDIDATES.find((c) => c.label === 'embeddinggemma-300m')!.documentPrefix,
    ).toBe('title: none | text: ');
  });
});

describe('rule winner and comparison', () => {
  const result = (
    label: string,
    licence: string,
    ranks: Array<number | null>,
  ): BakeoffResult => {
    const outcomes = ranks.map((rank, i) => ({
      id: `Q${i}`,
      rank,
      docRank: rank,
    }));
    return {
      label,
      ollamaModel: label,
      dimension: 8,
      licence,
      chunks: 1,
      summary: summarize(outcomes),
      byCategory: { direct: summarize(outcomes) },
      outcomes,
      indexSeconds: 1,
      chunksPerSecond: 1,
      queryMsP50: 1,
      queryMsP95: 1,
    };
  };
  const many = (n: number, rank: number | null) =>
    Array.from({ length: n }, () => rank);

  it('picks the best recall@5, then MRR@10, among permissive licences only', () => {
    const a = result('a', 'Apache-2.0', [...many(9, 2), 1]);
    const b = result('b', 'MIT', [...many(9, 1), 1]);
    const restricted = result('g', 'Gemma Terms of Use', many(10, 1));
    expect(ruleWinner([a, b, restricted])?.label).toBe('b');
    expect(ruleWinner([restricted])).toBeUndefined();
  });

  it('words a one-question edge as matched or slightly exceeded, and a broad edge as ahead', () => {
    const winner = result('w', 'MIT', many(60, 1));
    const close = result('c', 'MIT', [null, ...many(59, 1)]);
    const far = result(
      'f',
      'MIT',
      many(60, null).map((r, i) => (i % 2 ? 1 : r)),
    );
    const [vsClose, vsFar] = compareWithWinner(winner, [winner, close, far]);
    expect(describeComparison('w', vsClose!)).toMatch(
      /matched or slightly exceeded/,
    );
    expect(describeComparison('w', vsFar!)).toMatch(/ahead of f/);
  });

  it('renders the category table and the paired comparison', () => {
    const md = renderBakeoffMarkdown(
      [result('w', 'MIT', many(5, 1)), result('o', 'MIT', many(5, 2))],
      {},
      {
        command: 'x',
        commit: 'abc',
        dirty: false,
        date: 'd',
        cpu: 'c',
        gpu: 'g',
      },
    );
    expect(md).toContain('## By question category');
    expect(md).toContain('Rule winner: **w**');
    expect(md).toMatch(/\| o \| \+0\.000 .* \| \+0\.500 /);
  });
});
