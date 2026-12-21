import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import { goldSetProblems, loadGoldSet, normalizeText, parseGoldSet } from '../gold';

const corpus = loadCorpus();

describe('gold set', () => {
  const gold = loadGoldSet();

  it('is consistent with the corpus (every evidence passage exists verbatim, clearances match)', () => {
    expect(goldSetProblems(gold, corpus)).toEqual([]);
  });

  it('covers answerable, restricted and unanswerable questions', () => {
    const count = (kind: string) => gold.questions.filter((q) => q.kind === kind).length;
    expect(gold.questions.length).toBeGreaterThanOrEqual(80);
    expect(count('answerable')).toBeGreaterThanOrEqual(60);
    expect(count('restricted')).toBeGreaterThanOrEqual(8);
    expect(count('unanswerable')).toBeGreaterThanOrEqual(10);
  });
});

describe('parseGoldSet', () => {
  const base = { version: 1, description: 'x' };
  const q = { id: 'Q001', kind: 'answerable', minClearance: 'low', question: 'What is it?', evidence: [{ doc: 'D', text: 't' }] };

  it('rejects duplicate ids', () => {
    expect(() => parseGoldSet({ ...base, questions: [q, q] })).toThrow(/Duplicate/);
  });

  it('requires evidence for answerable questions and none for unanswerable ones', () => {
    expect(() => parseGoldSet({ ...base, questions: [{ ...q, evidence: [] }] })).toThrow();
    expect(() => parseGoldSet({ ...base, questions: [{ ...q, kind: 'unanswerable' }] })).toThrow();
    expect(parseGoldSet({ ...base, questions: [{ ...q, kind: 'unanswerable', evidence: [] }] }).questions).toHaveLength(1);
  });
});

describe('goldSetProblems', () => {
  const low = corpus.find((d) => d.criticality === 'low')!;
  const high = corpus.find((d) => d.criticality === 'high')!;
  const snippet = (body: string) => body.split('\n').find((l) => l.length > 40)!.slice(0, 30);
  const make = (overrides: object) => ({
    version: 1,
    description: 'x',
    questions: [{ id: 'Q001', kind: 'answerable', minClearance: 'low', question: 'What?', evidence: [{ doc: low.id, text: snippet(low.body) }], ...overrides }],
  });

  it('flags unknown documents, missing passages, low clearance and restricted questions on low documents', () => {
    expect(goldSetProblems(parseGoldSet(make({ evidence: [{ doc: 'NOPE', text: 'a' }] })), corpus)[0]).toMatch(/unknown document/);
    expect(goldSetProblems(parseGoldSet(make({ evidence: [{ doc: low.id, text: 'zzz not there zzz' }] })), corpus)[0]).toMatch(/not found/);
    expect(goldSetProblems(parseGoldSet(make({ evidence: [{ doc: high.id, text: snippet(high.body) }] })), corpus)[0]).toMatch(/minClearance/);
    expect(goldSetProblems(parseGoldSet(make({ kind: 'restricted', minClearance: 'high' })), corpus)[0]).toMatch(/restricted/);
  });

  it('ignores whitespace and case differences', () => {
    expect(normalizeText('  A\n\tB  c ')).toBe('a b c');
  });
});
