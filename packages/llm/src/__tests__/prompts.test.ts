import { describe, expect, it } from 'vitest';

import type { SearchResult } from '@kit/ingestion/hybrid-search';

import {
  ABSTENTION_MESSAGE,
  LANGUAGE_RULE,
  buildSystemPrompt,
  contextFor,
  extractCitations,
  focusDocument,
  formatContextBlock,
  isAbstention,
  passageHeading,
  selectContext,
} from '../prompts';

function result(
  overrides: Partial<SearchResult> & {
    metadata?: Record<string, unknown>;
  } = {},
): SearchResult {
  return {
    chunkId: 'c1',
    documentId: 'd1',
    content: 'Gauge R&R uses three appraisers and ten parts.',
    chunkIndex: 4,
    metadata: { clause: '4.2', clauseTitle: 'Acceptance criteria' },
    similarity: 0.71,
    fulltextRank: 0.2,
    combinedScore: 0.03,
    document: {
      title: 'PR-QA-07 Measurement System Analysis',
      criticality: 'low',
      docType: 'procedure',
      language: 'en',
      site: null,
      version: 'C',
    },
    ...overrides,
  };
}

describe('formatContextBlock', () => {
  it('labels passages S1..Sn with document, clause and version', () => {
    const { contextBlock, sources } = formatContextBlock([
      result(),
      result({
        documentId: 'd2',
        metadata: {},
        document: {
          ...result().document,
          title: 'WI-12 Torque check',
          version: null,
        },
      }),
    ]);
    expect(sources.map((s) => s.label)).toEqual(['S1', 'S2']);
    expect(sources[0]).toMatchObject({
      clause: '4.2',
      clauseTitle: 'Acceptance criteria',
      documentId: 'd1',
      chunkIndex: 4,
    });
    expect(sources[1]).toMatchObject({ clause: null, clauseTitle: null });
    expect(contextBlock).toContain(
      '[S1] PR-QA-07 Measurement System Analysis, clause 4.2 Acceptance criteria, version C\nGauge R&R',
    );
    expect(contextBlock).toContain('[S2] WI-12 Torque check\n');
  });

  it('ignores non-string or blank clause metadata', () => {
    const { sources } = formatContextBlock([
      result({ metadata: { clause: 7, clauseTitle: '  ' } }),
    ]);
    expect(sources[0]).toMatchObject({ clause: null, clauseTitle: null });
  });

  it('says plainly when there are no passages', () => {
    const { contextBlock, sources } = formatContextBlock([]);
    expect(sources).toEqual([]);
    expect(contextBlock).toMatch(/No passages/);
  });
});

describe('passageHeading', () => {
  it('omits the clause title when only the number is known', () => {
    expect(
      passageHeading({
        documentTitle: 'QM',
        clause: '8.5.1.1',
        clauseTitle: null,
        version: null,
      }),
    ).toBe('QM, clause 8.5.1.1');
  });
});

describe('extractCitations', () => {
  it('returns cited sources in first-citation order without duplicates', () => {
    expect(extractCitations('A [S2]. B [S1][S2]. C [S3]', 3)).toEqual({
      cited: [1, 0, 2],
      invalid: [],
    });
  });

  it('reports labels outside the provided sources', () => {
    expect(extractCitations('A [S0]. B [S4]. C [S4] [S1]', 3)).toEqual({
      cited: [0],
      invalid: ['[S0]', '[S4]'],
    });
  });

  it('ignores other bracketed text', () => {
    expect(extractCitations('See [Source 1] and [s1] and [S]', 2)).toEqual({
      cited: [],
      invalid: [],
    });
  });
});

describe('isAbstention', () => {
  it('accepts the exact message with spacing and final period differences only', () => {
    expect(isAbstention(ABSTENTION_MESSAGE)).toBe(true);
    expect(
      isAbstention(
        `  ${ABSTENTION_MESSAGE.replace(/\.$/, '').replace(/ /g, '  ')}\n`,
      ),
    ).toBe(true);
    expect(
      isAbstention(
        `${ABSTENTION_MESSAGE} But clause 4.2 says three appraisers.`,
      ),
    ).toBe(false);
  });
});

describe('buildSystemPrompt', () => {
  const base = {
    userQuery: 'How many appraisers?',
    searchResults: [result()],
    episodicMemory: { messages: [] },
    semanticFacts: [],
  };

  it('always includes the citation rules, the abstention sentence and the labelled passages', () => {
    const { systemPrompt, sources } = buildSystemPrompt({
      ...base,
      passedGuard: true,
    });
    expect(systemPrompt).toContain('[S2] or [S1][S3]');
    expect(systemPrompt).toContain(ABSTENTION_MESSAGE);
    expect(systemPrompt).toContain('[S1] PR-QA-07');
    expect(systemPrompt).not.toMatch(/insufficient/);
    expect(sources).toHaveLength(1);
  });

  it('gives one citation format and one refusal sentence, never a competing one', () => {
    const { systemPrompt } = buildSystemPrompt({ ...base, passedGuard: true });
    // A second format ("[Source: title]") made the model cite titles that the
    // app cannot link to passages, leaving answers with no checked citation.
    expect(systemPrompt).not.toMatch(/\[Source:/i);
    expect(systemPrompt).not.toMatch(/respond with exactly/i);
    expect(systemPrompt.split(ABSTENTION_MESSAGE)).toHaveLength(2);
  });

  it('keeps one citation format when calibrated abstention refused', () => {
    const { systemPrompt } = buildSystemPrompt({ ...base, passedGuard: false });
    expect(systemPrompt).not.toMatch(/\[Source:/i);
    // Both refusal instructions name the same sentence.
    expect(systemPrompt.match(/Reply with exactly:[^\n]*/g)).toEqual([
      `Reply with exactly: ${ABSTENTION_MESSAGE}`,
    ]);
  });

  it('always tells the model to answer in English', () => {
    expect(
      buildSystemPrompt({ ...base, passedGuard: true }).systemPrompt,
    ).toContain(LANGUAGE_RULE);
  });

  it('instructs abstention when calibrated abstention refused', () => {
    expect(
      buildSystemPrompt({ ...base, passedGuard: false }).systemPrompt,
    ).toMatch(/judged insufficient[\s\S]*Not found in your QMS documents/);
  });
});

describe('focusDocument and contextFor', () => {
  const doc = (id: string, title: string) => ({
    documentId: id,
    document: { title },
  });
  const ranked = [
    doc('msa', 'PR-QA-07 Measurement System Analysis'),
    doc('qm', 'QM-001 Quality Manual'),
    ...Array.from({ length: 7 }, () =>
      doc('msa', 'PR-QA-07 Measurement System Analysis'),
    ),
    doc('rq', 'RQ-001 Requirements Reference'),
  ];

  it('focuses the leading procedure when the question asks what our procedure requires', () => {
    expect(
      focusDocument('What does our procedure require for MSA?', ranked),
    ).toBe('msa');
    expect(
      focusDocument('What does our calibration work instruction say?', ranked),
    ).toBe('msa');
  });

  it('does not focus a question that does not ask about our procedure', () => {
    expect(
      focusDocument('What does IATF 16949 require for MSA?', ranked),
    ).toBeNull();
  });

  it('only focuses a PR- or WI- document among the top three results', () => {
    const manualFirst = [
      doc('qm', 'QM-001 Quality Manual'),
      doc('rq', 'RQ-001 Requirements Reference'),
      doc('cp', 'CP-HSG-100 Control Plan'),
      doc('msa', 'PR-QA-07 Measurement System Analysis'),
    ];
    expect(
      focusDocument('What does our procedure require?', manualFirst),
    ).toBeNull();
  });

  it('lets the focused procedure give up to six passages and keeps the others capped', () => {
    const picked = contextFor(
      'What does our procedure require for MSA?',
      ranked,
    );
    expect(picked.filter((r) => r.documentId === 'msa')).toHaveLength(6);
    expect(picked.map((r) => r.documentId)).toContain('rq');
    const plain = contextFor('What does the standard require for MSA?', ranked);
    expect(plain.filter((r) => r.documentId === 'msa')).toHaveLength(3);
  });
});

describe('selectContext', () => {
  const ranked = ['a', 'a', 'b', 'a', 'a', 'c', 'b'].map((documentId, i) => ({
    documentId,
    i,
  }));

  it('keeps ranking order and caps passages per document', () => {
    expect(selectContext(ranked, 2, 10).map((r) => r.i)).toEqual([
      0, 1, 2, 5, 6,
    ]);
  });

  it('stops at the total cap', () => {
    expect(selectContext(ranked, 3, 4).map((r) => r.i)).toEqual([0, 1, 2, 3]);
  });

  it('defaults to three per document and twelve in total', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      documentId: `d${i % 5}`,
    }));
    const picked = selectContext(many);
    expect(picked).toHaveLength(12);
    expect(
      Math.max(
        ...['d0', 'd1', 'd2', 'd3', 'd4'].map(
          (d) => picked.filter((p) => p.documentId === d).length,
        ),
      ),
    ).toBe(3);
  });
});
