import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  type ClauseMetadata,
  chunkByClause,
  parseHeading,
  referencedClauses,
  splitIntoSections,
} from '../clause-chunking';

/** The workspace root, found upwards so the test also runs from a mutation-testing sandbox. */
function workspaceRoot(from: string): string {
  let dir = from;
  while (!existsSync(resolve(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`No pnpm-workspace.yaml above ${from}`);
    dir = parent;
  }
  return dir;
}

const procedure = `# PR-QA-07 Measurement System Analysis

## 1 Purpose
This procedure supports IATF 16949 clause 7.1.5.1.1 and ISO 9001:2015 clause 7.1.5.

## 4 Method

### 4.1 Variable gauge study
A gauge R&R study uses three appraisers and ten parts.

### 4.2 Acceptance criteria
Below 10 percent is acceptable.

| Result | Decision |
|---|---|
| below 10 % | accept |
| above 30 % | reject |

## 5 Records
Results are stored in the register.`;

const meta = (c: { metadata?: Record<string, unknown> }) =>
  c.metadata as ClauseMetadata;

describe('parseHeading', () => {
  it.each([
    [
      '## 4.2 Acceptance criteria',
      { number: '4.2', title: 'Acceptance criteria', depth: 2 },
    ],
    [
      '8.5.1.1 Control plan',
      { number: '8.5.1.1', title: 'Control plan', depth: 4 },
    ],
    [
      '7.1.5. Monitoring and measuring resources',
      {
        number: '7.1.5',
        title: 'Monitoring and measuring resources',
        depth: 3,
      },
    ],
    ['# Quality Manual', { number: null, title: 'Quality Manual', depth: 1 }],
  ])('recognises %s', (line, expected) => {
    expect(parseHeading(line)).toEqual(expected);
  });

  it.each([
    'A gauge R&R study uses three appraisers.',
    '10 parts are measured three times',
    '4 Parts are measured three times.',
    '| 4.2 | Acceptance |',
    '',
    `1 ${'Very long line '.repeat(10)}`,
  ])('treats %j as body text', (line) => {
    expect(parseHeading(line)).toBeNull();
  });
});

describe('referencedClauses', () => {
  it('extracts standard clause numbers once, in order', () => {
    expect(
      referencedClauses(
        'See IATF 16949 clause 7.1.5.1.1, ISO 9001:2015 clause 7.1.5 and again IATF 16949 7.1.5.1.1.',
      ),
    ).toEqual(['7.1.5.1.1', '7.1.5']);
    expect(referencedClauses('Section 4.2 of this procedure')).toEqual([]);
  });
});

describe('splitIntoSections', () => {
  it('records the heading path from the top-level clause down', () => {
    const paths = splitIntoSections(procedure).map((s) => s.path.join(' / '));
    expect(paths).toContain('4 Method / 4.2 Acceptance criteria');
    // A numbered top-level clause replaces the unnumbered document heading at the same depth.
    expect(paths).toContain('5 Records');
  });

  it('handles plain text extracted from a PDF (no markdown)', () => {
    const plain =
      '7 Support\n7.1 Resources\nThe plant provides resources.\n7.1.5 Measuring resources\nGauges are calibrated.';
    const sections = splitIntoSections(plain).filter((s) => s.heading);
    expect(sections.map((s) => s.heading!.number)).toEqual([
      '7',
      '7.1',
      '7.1.5',
    ]);
    expect(sections[2]!.path).toEqual([
      '7 Support',
      '7.1 Resources',
      '7.1.5 Measuring resources',
    ]);
  });
});

describe('chunkByClause', () => {
  const chunks = chunkByClause(procedure, {
    title: 'PR-QA-07 Measurement System Analysis',
  });

  it('produces one chunk per clause with text, skipping headings without own text', () => {
    expect(chunks.map((c) => meta(c).clause)).toEqual(['1', '4.1', '4.2', '5']);
    expect(chunks.map((c) => c.index)).toEqual([0, 1, 2, 3]);
  });

  it('starts each chunk with a breadcrumb that does not repeat the document title', () => {
    expect(chunks[2]!.content.split('\n')[0]).toBe(
      'PR-QA-07 Measurement System Analysis > 4 Method > 4.2 Acceptance criteria',
    );
    expect(meta(chunks[2]!).path).toEqual([
      '4 Method',
      '4.2 Acceptance criteria',
    ]);
  });

  it('keeps a table whole and in the clause it belongs to', () => {
    expect(chunks[2]!.content).toContain(
      '| below 10 % | accept |\n| above 30 % | reject |',
    );
  });

  it('records standard clauses referenced by the clause text', () => {
    expect(meta(chunks[0]!).referencedClauses).toEqual(['7.1.5.1.1', '7.1.5']);
  });

  it('splits a long clause at sentence boundaries and numbers the parts', () => {
    const sentence =
      'The operator checks the bore diameter with the air gauge. ';
    const long = `## 6 Inspection\n${sentence.repeat(60)}`;
    const parts = chunkByClause(long, { targetSize: 400 });
    expect(parts.length).toBeGreaterThan(5);
    for (const p of parts) {
      expect(meta(p)).toMatchObject({ clause: '6', parts: parts.length });
      expect(
        p.content.split('\n\n').slice(1).join('\n\n').length,
      ).toBeLessThanOrEqual(400);
      expect(p.content.trimEnd().endsWith('.')).toBe(true);
    }
  });

  it('never splits a table, even above the target size', () => {
    const rows = Array.from(
      { length: 80 },
      (_, i) => `| C${i} | characteristic ${i} | 100 % |`,
    ).join('\n');
    const parts = chunkByClause(
      `## 3 Control plan\n| No | Characteristic | Frequency |\n|---|---|---|\n${rows}`,
      { targetSize: 300 },
    );
    expect(parts).toHaveLength(1);
    expect(parts[0]!.content).toContain('| C79 |');
  });

  it('keeps text before the first heading as a preamble without a clause', () => {
    const [first] = chunkByClause(
      'Document owner: Quality Manager.\n\n## 1 Purpose\nText.',
    );
    expect(meta(first!)).toMatchObject({ clause: null, path: [] });
    expect(first!.content).toBe('Document owner: Quality Manager.');
  });

  it('returns nothing for empty text and never loses body text (property over the demo corpus)', () => {
    expect(chunkByClause('   ')).toEqual([]);
    const corpusDir = resolve(workspaceRoot(__dirname), 'packages/eval/corpus');
    const body = readFileSync(
      resolve(corpusDir, 'PR-QA-07-measurement-system-analysis.md'),
      'utf8',
    ).split(/^---$/m)[2]!;
    const all = chunkByClause(body, {
      title: 'PR-QA-07 Measurement System Analysis',
    })
      .map((c) => c.content)
      .join('\n');
    const words = (t: string) =>
      t
        .replace(/^#+ .*$/gm, '')
        .split(/\s+/)
        .filter(Boolean);
    for (const w of new Set(words(body))) expect(all).toContain(w);
  });
});
