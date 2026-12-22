import { describe, expect, it } from 'vitest';

import { csvCell, toCsv } from '../../lib/csv';

describe('csvCell', () => {
  it('leaves plain text and numbers as they are and empties null', () => {
    expect(csvCell('Leak test')).toBe('Leak test');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('quotes commas, quotes and line breaks, doubling inner quotes', () => {
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('the "master" part')).toBe('"the ""master"" part"');
    expect(csvCell('line 1\nline 2')).toBe('"line 1\nline 2"');
  });

  it('neutralises text that a spreadsheet would run as a formula', () => {
    for (const formula of [
      '=HYPERLINK("http://x")',
      '+1+1',
      '-2+3',
      '@SUM(A1)',
      '\tTAB',
    ])
      expect(csvCell(formula).replace(/^"/, '').startsWith("'")).toBe(true);
    expect(csvCell('=1,2')).toBe(`"'=1,2"`);
  });
});

describe('toCsv', () => {
  it('writes a BOM, a header and CRLF-terminated rows', () => {
    expect(
      toCsv(
        ['Time', 'Details'],
        [
          ['2026-12-22', 'Saved 8D'],
          ['2026-12-21', null],
        ],
      ),
    ).toBe('\uFEFFTime,Details\r\n2026-12-22,Saved 8D\r\n2026-12-21,\r\n');
  });
});
