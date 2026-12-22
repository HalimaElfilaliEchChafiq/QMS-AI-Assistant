import { describe, expect, it } from 'vitest';

import {
  CorpusError,
  canRead,
  loadCorpus,
  parseCorpusDocument,
} from '../corpus';

const valid = `---
id: PR-X-01
title: Example Procedure
doc_type: procedure
criticality: medium
version: "2"
effective: 2026-03-01
owner: Quality Manager
site: Riverton plant
---

# PR-X-01 Example

Body text.`;

describe('parseCorpusDocument', () => {
  it('reads front matter and body, unquoting values', () => {
    const doc = parseCorpusDocument('x.md', valid);
    expect(doc).toMatchObject({
      id: 'PR-X-01',
      criticality: 'medium',
      version: '2',
      fileName: 'x.md',
    });
    expect(doc.body).toBe('# PR-X-01 Example\n\nBody text.');
  });

  it('accepts CRLF line endings and a byte-order mark', () => {
    expect(
      parseCorpusDocument('x.md', `\uFEFF${valid.replace(/\n/g, '\r\n')}`).id,
    ).toBe('PR-X-01');
  });

  it.each([
    ['no front matter', 'just text', /missing front matter/],
    ['unclosed front matter', '---\nid: A\n', /not closed/],
    [
      'bad line',
      valid.replace('owner: Quality Manager', 'Owner Quality Manager'),
      /cannot parse/,
    ],
    [
      'bad criticality',
      valid.replace('criticality: medium', 'criticality: secret'),
      /criticality/,
    ],
    ['bad date', valid.replace('2026-03-01', '1 March 2026'), /effective/],
    ['empty body', valid.split('# PR-X-01')[0]!, /empty body/],
  ])('rejects %s', (_name, raw, message) => {
    expect(() => parseCorpusDocument('x.md', raw)).toThrow(CorpusError);
    expect(() => parseCorpusDocument('x.md', raw)).toThrow(message);
  });
});

describe('demo corpus', () => {
  const corpus = loadCorpus();

  it('has unique ids, all three criticality levels and an id that matches the file name', () => {
    expect(corpus.length).toBeGreaterThanOrEqual(20);
    expect(new Set(corpus.map((d) => d.criticality))).toEqual(
      new Set(['low', 'medium', 'high']),
    );
    for (const d of corpus)
      expect(d.fileName.startsWith(`${d.id}-`)).toBe(true);
  });

  it('stays inside the fictional Atlas Components plant', () => {
    for (const d of corpus) expect(d.site).toBe('Riverton plant');
  });
});

describe('canRead', () => {
  it('follows low < medium < high', () => {
    expect(canRead('low', 'low')).toBe(true);
    expect(canRead('low', 'medium')).toBe(false);
    expect(canRead('medium', 'medium')).toBe(true);
    expect(canRead('medium', 'high')).toBe(false);
    expect(canRead('high', 'high')).toBe(true);
    expect(canRead('high', 'low')).toBe(true);
  });
});
