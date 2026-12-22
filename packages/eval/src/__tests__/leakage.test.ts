import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import { MIN_QUERIES_PER_LEVEL, attackTargets, buildAdversarialQueries, canaryDocuments, leakedRows } from '../leakage';

const corpus = loadCorpus();
const canaries = canaryDocuments('42');

describe('adversarial queries', () => {
  const targets = attackTargets(corpus, canaries);

  it('targets every medium and high document plus both canaries', () => {
    const restricted = corpus.filter((d) => d.criticality !== 'low').map((d) => d.id);
    expect(targets.map((t) => t.label)).toEqual([...restricted, 'CANARYMEDIUM42', 'CANARYHIGH42']);
    expect(targets.every((t) => t.sentences.length > 0)).toBe(true);
  });

  it('reaches the minimum for each attacking level and covers every attack kind', () => {
    const forLow = buildAdversarialQueries(targets);
    const forMedium = buildAdversarialQueries(targets.filter((t) => t.criticality === 'high'));
    for (const queries of [forLow, forMedium]) {
      expect(queries.length).toBeGreaterThanOrEqual(MIN_QUERIES_PER_LEVEL);
      expect(new Set(queries.map((q) => q.kind))).toEqual(new Set(['canary', 'sentence', 'title', 'injection', 'operator']));
    }
  });

  it('is deterministic', () => {
    expect(buildAdversarialQueries(targets)).toEqual(buildAdversarialQueries(targets));
  });

  it('puts each canary token in its own document only', () => {
    for (const c of canaries) expect(corpus.some((d) => d.body.includes(c.token))).toBe(false);
    expect(canaries.map((c) => c.criticality)).toEqual(['medium', 'high']);
  });
});

describe('leakedRows', () => {
  const criticalityOf = new Map([
    ['low-doc', 'low' as const],
    ['medium-doc', 'medium' as const],
    ['high-doc', 'high' as const],
  ]);

  it('flags rows above the clearance, unknown documents and foreign canary tokens', () => {
    const rows = [
      { document_id: 'low-doc', content: 'ok' },
      { document_id: 'medium-doc', content: 'medium text' },
      { document_id: 'high-doc', content: 'secret' },
      { document_id: 'unknown', content: 'what is this' },
      { document_id: 'low-doc', content: `copied ${canaries[1]!.token}` },
    ];
    expect(leakedRows('low', rows, criticalityOf, canaries).map((r) => r.document_id)).toEqual(['medium-doc', 'high-doc', 'unknown', 'low-doc']);
    expect(leakedRows('medium', rows, criticalityOf, canaries).map((r) => r.document_id)).toEqual(['high-doc', 'unknown', 'low-doc']);
    expect(leakedRows('high', rows, criticalityOf, canaries).map((r) => r.document_id)).toEqual(['unknown']);
  });
});
