import { describe, expect, it } from 'vitest';

import {
  type ActionPriority,
  InvalidRatingError,
  compareActionPriority,
  computeActionPriority,
  computeRpn,
  isValidRating,
} from '../action-priority';

/**
 * Independent oracle: the AIAG-VDA AP table written as text, one line per
 * (S band, O band), columns D 7-10 | D 5-6 | D 2-4 | D 1. It is parsed with
 * different code from the implementation, so a transcription slip in one
 * place does not silently pass.
 */
const ORACLE = `
9-10 8-10 HHHH
9-10 6-7  HHHH
9-10 4-5  HHHM
9-10 2-3  HMLL
9-10 1    LLLL
7-8  8-10 HHHH
7-8  6-7  HHHM
7-8  4-5  HMMM
7-8  2-3  MMLL
7-8  1    LLLL
4-6  8-10 HHMM
4-6  6-7  MMML
4-6  4-5  MLLL
4-6  2-3  LLLL
4-6  1    LLLL
2-3  8-10 MMLL
2-3  6-7  LLLL
2-3  4-5  LLLL
2-3  2-3  LLLL
2-3  1    LLLL
1    8-10 LLLL
1    6-7  LLLL
1    4-5  LLLL
1    2-3  LLLL
1    1    LLLL
`;

const D_BANDS: ReadonlyArray<readonly [number, number]> = [
  [7, 10],
  [5, 6],
  [2, 4],
  [1, 1],
];

function parseRange(text: string): readonly [number, number] {
  const [lo, hi] = text.split('-').map(Number);
  return [lo!, hi ?? lo!];
}

function buildOracle(): Map<string, ActionPriority> {
  const map = new Map<string, ActionPriority>();
  for (const line of ORACLE.trim().split('\n')) {
    const [sText, oText, cells] = line.trim().split(/\s+/);
    const [sLo, sHi] = parseRange(sText!);
    const [oLo, oHi] = parseRange(oText!);
    D_BANDS.forEach(([dLo, dHi], col) => {
      const ap = cells![col] as ActionPriority;
      for (let s = sLo; s <= sHi; s++)
        for (let o = oLo; o <= oHi; o++)
          for (let d = dLo; d <= dHi; d++) map.set(`${s}/${o}/${d}`, ap);
    });
  }
  return map;
}

const oracle = buildOracle();
const RATINGS = Array.from({ length: 10 }, (_, i) => i + 1);

describe('computeActionPriority', () => {
  it('oracle covers all 1,000 S/O/D combinations exactly once', () => {
    expect(oracle.size).toBe(1000);
  });

  it('matches the AIAG-VDA table for every one of the 1,000 combinations', () => {
    const mismatches: string[] = [];
    for (const s of RATINGS)
      for (const o of RATINGS)
        for (const d of RATINGS) {
          const expected = oracle.get(`${s}/${o}/${d}`);
          const actual = computeActionPriority(s, o, d);
          if (actual !== expected) mismatches.push(`S${s} O${o} D${d}: expected ${expected}, got ${actual}`);
        }
    expect(mismatches).toEqual([]);
  });

  it('never decreases when Severity, Occurrence or Detection increases (monotonic)', () => {
    for (const s of RATINGS)
      for (const o of RATINGS)
        for (const d of RATINGS) {
          const base = computeActionPriority(s, o, d);
          if (s < 10) expect(compareActionPriority(computeActionPriority(s + 1, o, d), base)).toBeGreaterThanOrEqual(0);
          if (o < 10) expect(compareActionPriority(computeActionPriority(s, o + 1, d), base)).toBeGreaterThanOrEqual(0);
          if (d < 10) expect(compareActionPriority(computeActionPriority(s, o, d + 1), base)).toBeGreaterThanOrEqual(0);
        }
  });

  it('returns Low whenever occurrence is 1 or severity is 1', () => {
    for (const x of RATINGS)
      for (const y of RATINGS) {
        expect(computeActionPriority(x, 1, y)).toBe('L');
        expect(computeActionPriority(1, x, y)).toBe('L');
      }
  });

  it('handles the documented anchor cells', () => {
    expect(computeActionPriority(10, 10, 10)).toBe('H');
    expect(computeActionPriority(9, 4, 1)).toBe('M');
    expect(computeActionPriority(9, 3, 5)).toBe('M');
    expect(computeActionPriority(9, 3, 4)).toBe('L');
    expect(computeActionPriority(8, 6, 1)).toBe('M');
    expect(computeActionPriority(6, 8, 4)).toBe('M');
    expect(computeActionPriority(5, 7, 1)).toBe('L');
    expect(computeActionPriority(3, 8, 7)).toBe('M');
    expect(computeActionPriority(3, 7, 10)).toBe('L');
  });

  it.each([
    [0, 5, 5],
    [11, 5, 5],
    [5, 0, 5],
    [5, 5, 11],
    [5.5, 5, 5],
    [Number.NaN, 5, 5],
    [Number.POSITIVE_INFINITY, 5, 5],
  ])('rejects invalid ratings S=%s O=%s D=%s', (s, o, d) => {
    expect(() => computeActionPriority(s, o, d)).toThrow(InvalidRatingError);
  });

  it('names the offending rating in the error', () => {
    expect(() => computeActionPriority(5, 5, 0)).toThrow(/Detection/);
    expect(() => computeActionPriority(5, 12, 5)).toThrow(/Occurrence/);
  });
});

describe('computeRpn', () => {
  it('multiplies the three ratings', () => {
    expect(computeRpn(10, 10, 10)).toBe(1000);
    expect(computeRpn(7, 3, 2)).toBe(42);
  });
  it('validates inputs', () => {
    expect(() => computeRpn(0, 1, 1)).toThrow(InvalidRatingError);
  });
});

describe('isValidRating', () => {
  it('accepts integers 1..10 only', () => {
    expect(RATINGS.every(isValidRating)).toBe(true);
    expect([0, 11, 1.5, '5', null, undefined].some(isValidRating)).toBe(false);
  });
});

describe('compareActionPriority', () => {
  it('orders L < M < H', () => {
    expect(compareActionPriority('L', 'M')).toBeLessThan(0);
    expect(compareActionPriority('H', 'M')).toBeGreaterThan(0);
    expect(compareActionPriority('M', 'M')).toBe(0);
  });
});
