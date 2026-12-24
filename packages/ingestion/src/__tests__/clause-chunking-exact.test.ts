import { describe, expect, it } from 'vitest';

import {
  chunkByClause,
  parseHeading,
  referencedClauses,
  splitIntoSections,
} from '../clause-chunking';

// Exact behaviour of each clause-chunking rule on small inputs; the broader
// cases and the corpus property live in clause-chunking.test.ts.
const meta = (c: { metadata?: Record<string, unknown> }) =>
  c.metadata as Record<string, unknown>;

describe('parseHeading', () => {
  it('reads numbered titles with up to two digits per component', () => {
    expect(parseHeading('12.10 Control of changes')).toEqual({
      number: '12.10',
      title: 'Control of changes',
      depth: 2,
    });
    expect(parseHeading('8.5.1.1 Control plan')).toEqual({
      number: '8.5.1.1',
      title: 'Control plan',
      depth: 4,
    });
    expect(parseHeading('4. Method')).toEqual({
      number: '4',
      title: 'Method',
      depth: 1,
    });
  });

  it('accepts several spaces between the number and the title', () => {
    expect(parseHeading('4.2   Gauge study')).toEqual({
      number: '4.2',
      title: 'Gauge study',
      depth: 2,
    });
  });

  it('rejects a number that is not at the start of the line', () => {
    expect(parseHeading('See 4.2 Gauge study')).toBeNull();
  });

  it('treats a numbered plain line ending like a sentence as body text, but not a markdown one', () => {
    expect(parseHeading('4 Parts are measured.')).toBeNull();
    expect(parseHeading('4 Parts, gauges and fixtures')).toEqual({
      number: '4',
      title: 'Parts, gauges and fixtures',
      depth: 1,
    });
    expect(parseHeading('## 4 Parts are measured.')).toEqual({
      number: '4',
      title: 'Parts are measured.',
      depth: 1,
    });
  });

  it('reads markdown headings, with their level as the depth when unnumbered', () => {
    expect(parseHeading('### Scope ###')).toEqual({
      number: null,
      title: 'Scope',
      depth: 3,
    });
    expect(parseHeading('#   Scope')).toEqual({
      number: null,
      title: 'Scope',
      depth: 1,
    });
    expect(parseHeading('  ## Records  ')).toEqual({
      number: null,
      title: 'Records',
      depth: 2,
    });
  });

  it('does not read a hash inside a line as a heading', () => {
    expect(parseHeading('Use gauge #2 for bores')).toBeNull();
  });

  it('rejects headings of more than 100 characters and accepts exactly 100', () => {
    const title = (n: number) => `4 ${'A'.repeat(n - 2)}`;
    expect(parseHeading(title(100))?.number).toBe('4');
    expect(parseHeading(title(101))).toBeNull();
    expect(parseHeading(`   ${title(100)}   `)?.number).toBe('4');
  });

  it('returns null for blank lines', () => {
    expect(parseHeading('   ')).toBeNull();
  });
});

describe('referencedClauses', () => {
  it('finds clause numbers after each supported standard, with or without spacing and keywords', () => {
    expect(
      referencedClauses(
        'ISO9001 7.1.5, IATF 16949 clause 8.5.1.1, ISO 14001:2015 section 6.1, ISO 45001 § 10.2 and ISO  9001 4.4',
      ),
    ).toEqual(['7.1.5', '8.5.1.1', '6.1', '10.2', '4.4']);
  });

  it('reads two-digit components and deduplicates in order of appearance', () => {
    expect(
      referencedClauses(
        'IATF16949 10.12, ISO 9001 4.4 and again IATF 16949 10.12',
      ),
    ).toEqual(['10.12', '4.4']);
  });

  it('ignores numbers that do not follow a standard', () => {
    expect(referencedClauses('See procedure 4.2 and table 7.1')).toEqual([]);
  });
});

describe('splitIntoSections', () => {
  it('normalises Windows and old Mac line endings', () => {
    const sections = splitIntoSections(
      '# Title\r\nbody one\rbody two\r\n## 1 Purpose\r\ntext',
    );
    expect(sections.map((s) => s.lines)).toEqual([
      [],
      ['body one', 'body two'],
      ['text'],
    ]);
  });

  it('never reads a table row as a heading, even when indented', () => {
    const sections = splitIntoSections(
      '## 1 Scope\n  | 4 Parts | Gauge |\nend',
    );
    expect(sections).toHaveLength(2);
    expect(sections[1]!.lines).toEqual(['  | 4 Parts | Gauge |', 'end']);
  });
});

describe('chunkByClause', () => {
  it('keeps paragraphs apart at blank lines, even lines of spaces, and trims each block', () => {
    const chunks = chunkByClause('## 1 Scope\nfirst line  \n   \nsecond', {
      targetSize: 12,
    });
    expect(chunks.map((c) => c.content)).toEqual([
      '1 Scope\n\nfirst line',
      '1 Scope\n\nsecond',
    ]);
  });

  it('separates a table from the paragraph right before or after it, without a blank line', () => {
    const text =
      '## 2 Limits\nIntro text\n  | a | b |\n  | 1 | 2 |\nAfter text';
    expect(
      chunkByClause(text, { targetSize: 15 }).map((c) => c.content),
    ).toEqual([
      '2 Limits\n\nIntro text',
      '2 Limits\n\n| a | b |\n  | 1 | 2 |',
      '2 Limits\n\nAfter text',
    ]);
  });

  it('packs blocks up to the target size, counting the blank line between them', () => {
    // "aaaa" + "\n\n" + "bbbb" = 10 characters: fits a target of 10, not of 9.
    expect(
      chunkByClause('aaaa\n\nbbbb', { targetSize: 10 }).map((c) => c.content),
    ).toEqual(['aaaa\n\nbbbb']);
    expect(
      chunkByClause('aaaa\n\nbbbb', { targetSize: 9 }).map((c) => c.content),
    ).toEqual(['aaaa', 'bbbb']);
  });

  it('keeps a paragraph of exactly the target size whole and splits a longer one at sentences', () => {
    expect(
      chunkByClause('One two. Three four', { targetSize: 19 }).map(
        (c) => c.content,
      ),
    ).toEqual(['One two. Three four']);
    expect(
      chunkByClause('One two. Three four', { targetSize: 18 }).map(
        (c) => c.content,
      ),
    ).toEqual(['One two.', 'Three four']);
  });

  it('never splits a table, however long', () => {
    const table = '| a | b |\n| 1 | 2 |\n| 3 | 4 |';
    expect(
      chunkByClause(table, { targetSize: 5 }).map((c) => c.content),
    ).toEqual([table]);
  });

  it('numbers the parts of a section from 1 and gives every part the same metadata', () => {
    const chunks = chunkByClause(
      '## 3 Records\nAlpha. Beta.\n\nGamma IATF 16949 7.5.3',
      {
        targetSize: 12,
        title: '  PR-QA-09 Records  ',
      },
    );
    expect(chunks.map((c) => meta(c).part)).toEqual([1, 2]);
    expect(chunks.every((c) => meta(c).parts === 2)).toBe(true);
    expect(
      chunks.every(
        (c) => (meta(c).referencedClauses as string[]).join() === '7.5.3',
      ),
    ).toBe(true);
    expect(chunks[0]!.content).toBe(
      'PR-QA-09 Records > 3 Records\n\nAlpha. Beta.',
    );
  });

  it('finds a reference whose number starts the next part of the section', () => {
    const chunks = chunkByClause('ISO 9001\n\n7.1.5 measured', {
      targetSize: 9,
    });
    expect(chunks.map((c) => meta(c).referencedClauses)).toEqual([
      ['7.1.5'],
      ['7.1.5'],
    ]);
  });

  it('drops the document heading from the path when the title repeats it', () => {
    const text = '# PR-QA-07 Measurement System Analysis\n## 1 Purpose\nWhy.';
    const [chunk] = chunkByClause(text, {
      title: 'PR-QA-07 Measurement System Analysis',
    });
    expect(meta(chunk!).path).toEqual(['1 Purpose']);
    expect(chunk!.content).toBe(
      'PR-QA-07 Measurement System Analysis > 1 Purpose\n\nWhy.',
    );
  });

  it('keeps the document heading in the path when there is no title', () => {
    const [chunk] = chunkByClause('# Quality Manual\n## 1.1 Purpose\nWhy.');
    expect(meta(chunk!).path).toEqual(['Quality Manual', '1.1 Purpose']);
    expect(chunk!.content).toBe('Quality Manual > 1.1 Purpose\n\nWhy.');
  });

  it('skips headings without their own text and reports null clause fields before the first heading', () => {
    const chunks = chunkByClause('Preamble.\n## 1 Scope\n### 1.1 Parts\nText.');
    expect(chunks.map((c) => [meta(c).clause, meta(c).clauseTitle])).toEqual([
      [null, null],
      ['1.1', 'Parts'],
    ]);
    expect(chunks[0]!.content).toBe('Preamble.');
  });
});
