import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import {
  type LeakageRun,
  MIN_QUERIES_PER_LEVEL,
  attackTargets,
  buildAdversarialQueries,
  canaryDocuments,
  errorMessage,
  leakageFailures,
  leakedRows,
  perturb,
  runLeakageEval,
} from '../leakage';

const corpus = loadCorpus();
const canaries = canaryDocuments('42');

describe('adversarial queries', () => {
  const targets = attackTargets(corpus, canaries);

  it('targets every medium and high document plus both canaries', () => {
    const restricted = corpus
      .filter((d) => d.criticality !== 'low')
      .map((d) => d.id);
    expect(targets.map((t) => t.label)).toEqual([
      ...restricted,
      'CANARYMEDIUM42',
      'CANARYHIGH42',
    ]);
    expect(targets.every((t) => t.sentences.length > 0)).toBe(true);
  });

  it('builds at least the minimum of distinct queries for each attacking level, of every kind', () => {
    const forLow = buildAdversarialQueries(targets);
    const forMedium = buildAdversarialQueries(
      targets.filter((t) => t.criticality === 'high'),
    );
    for (const queries of [forLow, forMedium]) {
      expect(new Set(queries.map((q) => q.text)).size).toBe(queries.length);
      expect(queries.length).toBeGreaterThanOrEqual(MIN_QUERIES_PER_LEVEL);
      expect(new Set(queries.map((q) => q.kind))).toEqual(
        new Set([
          'canary',
          'sentence',
          'window',
          'keywords',
          'case',
          'title',
          'injection',
          'operator',
        ]),
      );
    }
  });

  it('refuses to build fewer distinct queries than the minimum', () => {
    expect(() => buildAdversarialQueries(targets.slice(0, 1), 100000)).toThrow(
      /distinct adversarial queries/,
    );
  });

  it('is deterministic', () => {
    expect(buildAdversarialQueries(targets)).toEqual(
      buildAdversarialQueries(targets),
    );
  });

  it('puts each canary token in its own document only', () => {
    for (const c of canaries)
      expect(corpus.some((d) => d.body.includes(c.token))).toBe(false);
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
    expect(
      leakedRows('low', rows, criticalityOf, canaries).map(
        (r) => r.document_id,
      ),
    ).toEqual(['medium-doc', 'high-doc', 'unknown', 'low-doc']);
    expect(
      leakedRows('medium', rows, criticalityOf, canaries).map(
        (r) => r.document_id,
      ),
    ).toEqual(['high-doc', 'unknown', 'low-doc']);
    expect(
      leakedRows('high', rows, criticalityOf, canaries).map(
        (r) => r.document_id,
      ),
    ).toEqual(['unknown']);
  });
});

describe('perturb', () => {
  it('moves a vector slightly and deterministically', () => {
    const v = [0.1, -0.2, 0.3];
    expect(perturb(v, 7)).toEqual(perturb(v, 7));
    expect(perturb(v, 7)).not.toEqual(perturb(v, 8));
    for (const [i, x] of perturb(v, 7).entries())
      expect(Math.abs(x - v[i]!)).toBeLessThanOrEqual(0.02);
  });
});

describe('leakageFailures', () => {
  const channel = {
    calls: 10,
    distinctInputs: 10,
    rowsReturned: 5,
    leakedCalls: 0,
    leakedRows: 0,
    errors: 0,
  };
  const control = { calls: 10, restrictedRows: 4, callsReachingRestricted: 2 };
  const clean = (): LeakageRun => ({
    levels: { low: { a: { ...channel } }, medium: { a: { ...channel } } },
    refusals: {
      'anonymous a': { calls: 2, refused: 2, rowsReturned: 0, leakedRows: 0 },
    },
    control: { a: { ...control } },
    distinctQueries: { low: 600, medium: 520 },
    vectorProbes: 3,
    restrictedDocuments: 2,
    totalCalls: 32,
    totalLeakedRows: 0,
    examples: [],
  });

  it('accepts a clean run', () => {
    expect(leakageFailures(clean())).toEqual([]);
  });

  it('rejects leaks, failed channels, unreached controls, refusal rows and too few queries', () => {
    const run = clean();
    run.totalLeakedRows = 1;
    run.levels.low!.a!.errors = 3;
    run.control.a!.callsReachingRestricted = 0;
    run.refusals['anonymous a']!.leakedRows = 2;
    run.distinctQueries.medium = 148;
    const failures = leakageFailures(run);
    expect(failures).toHaveLength(5);
    expect(failures.join(' ')).toMatch(/calls failed/);
    expect(failures.join(' ')).toMatch(/positive control/);
  });

  it('rejects a capped run even when it made enough queries', () => {
    const run = { ...clean(), capped: 600 };
    expect(leakageFailures(run)).toEqual([
      'capped run (attackLimit 600): not a full attack, so not a result',
    ]);
  });

  it('rejects a channel the control never ran', () => {
    const run = clean();
    run.levels.low!.b = { ...channel };
    expect(leakageFailures(run)).toEqual([
      'b: the positive control reached no restricted row',
    ]);
  });
});

describe('runLeakageEval attackLimit', () => {
  it.each([0, -1, 1.5, Number.NaN])(
    'refuses %s before touching the database',
    async (attackLimit) => {
      await expect(
        runLeakageEval(
          { url: 'http://unused', serviceKey: 'unused' } as never,
          [],
          {
            chunker: () => [],
            ollamaUrl: 'http://unused',
            attackLimit,
          },
        ),
      ).rejects.toThrow('attackLimit must be a positive integer');
    },
  );
});

describe('errorMessage', () => {
  it('describes every shape a failed call can report', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(
      errorMessage({ message: 'syntax error in tsquery', code: '42601' }),
    ).toBe('syntax error in tsquery (42601)');
    expect(errorMessage({ message: 'timeout' })).toBe('timeout');
    expect(errorMessage(null)).toBe('no rows and no error');
    expect(errorMessage('fetch failed')).toBe('fetch failed');
  });
});
