import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import tableFile from '../../data/ap-table.aiag-vda-2019.json';
import {
  AP_STATEMENT,
  type ActionPriority,
  DEFAULT_AP_TABLE,
  InvalidApTableError,
  InvalidRatingError,
  compareActionPriority,
  compileApTable,
  computeActionPriority,
  computeRpn,
  findMonotonicityViolations,
  isValidRating,
} from '../action-priority';
import {
  getConfiguredApTable,
  loadApTableFromFile,
  resetApTableCache,
} from '../ap-table-loader';

type Rows = Record<string, Record<string, string>>;
const RATINGS = Array.from({ length: 10 }, (_, i) => i + 1);
const ORDER: Record<ActionPriority, number> = { L: 0, M: 1, H: 2 };

const sBands = tableFile.bands.severity.map(([a, b]) =>
  a === b ? `${a}` : `${a}-${b}`,
);
const oBands = tableFile.bands.occurrence.map(([a, b]) =>
  a === b ? `${a}` : `${a}-${b}`,
);
const dBands = tableFile.bands.detection.map(([a, b]) =>
  a === b ? `${a}` : `${a}-${b}`,
);

function inBand(r: number, label: string): boolean {
  const [lo, hi] = label.split('-').map(Number);
  return r >= lo! && r <= (hi ?? lo!);
}

/** Independent lookup straight from the file's rows (different code from compileApTable). */
function lookupFromFile(rows: Rows, s: number, o: number, d: number): string {
  const sl = sBands.find((b) => inBand(s, b))!;
  const ol = oBands.find((b) => inBand(o, b))!;
  const di = dBands.findIndex((b) => inBand(d, b));
  return rows[sl]![ol]![di]!;
}

function votesFor(sl: string, ol: string, di: number): Record<string, number> {
  const votes: Record<string, number> = {};
  for (const src of tableFile.sources) {
    const letter = (src.rows as Rows)[sl]?.[ol]?.[di];
    if (letter && letter !== '?') votes[letter] = (votes[letter] ?? 0) + 1;
  }
  return votes;
}

function majority(votes: Record<string, number>): ActionPriority {
  const entries = Object.entries(votes) as Array<[ActionPriority, number]>;
  const top = Math.max(...entries.map(([, n]) => n));
  const tied = entries.filter(([, n]) => n === top).map(([v]) => v);
  // tieBreak "higher": the highest priority among the tied values.
  return tied.sort((a, b) => ORDER[b] - ORDER[a])[0]!;
}

describe('AP data file', () => {
  it('uses the agreed honesty statement', () => {
    expect(tableFile.statement).toBe(AP_STATEMENT);
    expect(DEFAULT_AP_TABLE.statement).toBe(AP_STATEMENT);
    expect(tableFile.tieBreak).toBe('higher');
  });

  it('cites at least 5 independent sources, each with a URL', () => {
    expect(tableFile.sources.length).toBeGreaterThanOrEqual(5);
    expect(
      new Set(tableFile.sources.map((s) => new URL(s.url).hostname)).size,
    ).toBe(tableFile.sources.length);
  });

  it('has every cell covered by at least two sources', () => {
    for (const sl of sBands)
      for (const ol of oBands)
        dBands.forEach((_, di) => {
          const n = Object.values(votesFor(sl, ol, di)).reduce(
            (a, b) => a + b,
            0,
          );
          expect(n, `S${sl} O${ol} D${dBands[di]}`).toBeGreaterThanOrEqual(2);
        });
  });

  it('publishes exactly the majority value of the sources for every cell', () => {
    const mismatches: string[] = [];
    for (const sl of sBands)
      for (const ol of oBands)
        dBands.forEach((dl, di) => {
          const expected = majority(votesFor(sl, ol, di));
          const published = (tableFile.rows as Rows)[sl]![ol]![di];
          if (published !== expected)
            mismatches.push(
              `S${sl} O${ol} D${dl}: published ${published}, majority ${expected}`,
            );
        });
    expect(mismatches).toEqual([]);
  });

  it('documents every non-unanimous cell with the exact vote count', () => {
    const contested: string[] = [];
    for (const sl of sBands)
      for (const ol of oBands)
        dBands.forEach((dl, di) => {
          const votes = votesFor(sl, ol, di);
          if (Object.keys(votes).length > 1)
            contested.push(`${sl}|${ol}|${dl}|${JSON.stringify(votes)}`);
        });
    const noted = tableFile.cellNotes.map((n) => {
      const sorted = Object.fromEntries(
        Object.entries(n.votes).sort(([a], [b]) => a.localeCompare(b)),
      );
      return `${n.severity}|${n.occurrence}|${n.detection}|${JSON.stringify(sorted)}`;
    });
    const normalise = (x: string) => {
      const [s, o, d, v] = x.split('|');
      const sorted = Object.fromEntries(
        Object.entries(JSON.parse(v!) as Record<string, number>).sort(
          ([a], [b]) => a.localeCompare(b),
        ),
      );
      return `${s}|${o}|${d}|${JSON.stringify(sorted)}`;
    };
    expect(noted.map(normalise).sort()).toEqual(
      contested.map(normalise).sort(),
    );
  });

  it('records the noted value as the published value', () => {
    for (const n of tableFile.cellNotes) {
      const di = dBands.indexOf(n.detection);
      expect((tableFile.rows as Rows)[n.severity]![n.occurrence]![di]).toBe(
        n.value,
      );
    }
  });
});

describe('computeActionPriority with the default table', () => {
  it('matches the data file for all 1,000 S/O/D combinations', () => {
    const mismatches: string[] = [];
    for (const s of RATINGS)
      for (const o of RATINGS)
        for (const d of RATINGS) {
          const expected = lookupFromFile(tableFile.rows as Rows, s, o, d);
          const actual = computeActionPriority(s, o, d);
          if (actual !== expected)
            mismatches.push(
              `S${s} O${o} D${d}: expected ${expected}, got ${actual}`,
            );
        }
    expect(mismatches).toEqual([]);
  });

  it('is monotonic: raising S, O or D never lowers AP', () => {
    expect(findMonotonicityViolations(DEFAULT_AP_TABLE)).toEqual([]);
  });

  it('returns Low whenever severity or occurrence is 1', () => {
    for (const x of RATINGS)
      for (const y of RATINGS) {
        expect(computeActionPriority(1, x, y)).toBe('L');
        expect(computeActionPriority(x, 1, y)).toBe('L');
      }
  });

  it('handles anchor cells, including the contested ones', () => {
    expect(computeActionPriority(10, 10, 10)).toBe('H');
    expect(computeActionPriority(9, 4, 1)).toBe('M');
    expect(computeActionPriority(9, 3, 5)).toBe('M');
    expect(computeActionPriority(10, 2, 2)).toBe('L');
    expect(computeActionPriority(8, 6, 1)).toBe('M');
    expect(computeActionPriority(6, 4, 4)).toBe('L');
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

/** A company table: all High, with its own band layout, to prove replaceability. */
function companyTable(overrides: Record<string, unknown> = {}) {
  return {
    id: 'acme-official',
    title: 'ACME licensed copy',
    statement: 'Company AP table',
    bands: {
      severity: [[1, 10]],
      occurrence: [
        [1, 5],
        [6, 10],
      ],
      detection: [[1, 10]],
    },
    rows: { '1-10': { '1-5': 'L', '6-10': 'H' } },
    ...overrides,
  };
}

describe('compileApTable (replaceable tables)', () => {
  it('compiles a company table with different bands', () => {
    const t = compileApTable(companyTable());
    expect(computeActionPriority(10, 5, 10, t)).toBe('L');
    expect(computeActionPriority(1, 6, 1, t)).toBe('H');
    expect(t.id).toBe('acme-official');
  });

  it.each([
    [
      'a gap in the bands',
      {
        bands: {
          severity: [[1, 9]],
          occurrence: [
            [1, 5],
            [6, 10],
          ],
          detection: [[1, 10]],
        },
      },
      /severity rating 10 is not in any band/,
    ],
    [
      'overlapping bands',
      {
        bands: {
          severity: [[1, 10]],
          occurrence: [
            [1, 6],
            [6, 10],
          ],
          detection: [[1, 10]],
        },
      },
      /occurrence rating 6 is in more than one band/,
    ],
    [
      'a band outside 1..10',
      {
        bands: {
          severity: [[0, 10]],
          occurrence: [
            [1, 5],
            [6, 10],
          ],
          detection: [[1, 10]],
        },
      },
      /outside 1\.\.10/,
    ],
    [
      'an inverted band',
      {
        bands: {
          severity: [[10, 1]],
          occurrence: [
            [1, 5],
            [6, 10],
          ],
          detection: [[1, 10]],
        },
      },
      /lower bound/,
    ],
    [
      'a missing row',
      { rows: { '1-10': { '1-5': 'L' } } },
      /missing row severity 1-10, occurrence 6-10/,
    ],
    [
      'a wrong letter',
      { rows: { '1-10': { '1-5': 'X', '6-10': 'H' } } },
      /must have 1 letters/,
    ],
    [
      'a wrong length',
      { rows: { '1-10': { '1-5': 'LL', '6-10': 'H' } } },
      /must have 1 letters/,
    ],
    ['no id', { id: '' }, /id/],
  ])('rejects %s', (_, overrides, message) => {
    expect(() => compileApTable(companyTable(overrides))).toThrow(message);
  });

  it('reports monotonicity violations of a bad table', () => {
    const t = compileApTable(
      companyTable({ rows: { '1-10': { '1-5': 'H', '6-10': 'L' } } }),
    );
    expect(findMonotonicityViolations(t).length).toBeGreaterThan(0);
  });
});

describe('ap-table-loader', () => {
  afterEach(() => resetApTableCache());

  it('uses the default table when AP_TABLE_PATH is not set', () => {
    expect(getConfiguredApTable({}).id).toBe(DEFAULT_AP_TABLE.id);
  });

  it('loads and caches a company table from AP_TABLE_PATH', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ap-'));
    const file = join(dir, 'ap.json');
    writeFileSync(file, JSON.stringify(companyTable()));
    const t = getConfiguredApTable({ AP_TABLE_PATH: file });
    expect(t.id).toBe('acme-official');
    expect(getConfiguredApTable({ AP_TABLE_PATH: file })).toBe(t);
  });

  it('fails loudly on an unreadable or invalid file', () => {
    expect(() =>
      loadApTableFromFile(join(tmpdir(), 'does-not-exist-ap.json')),
    ).toThrow(InvalidApTableError);
    const dir = mkdtempSync(join(tmpdir(), 'ap-'));
    const file = join(dir, 'bad.json');
    writeFileSync(file, '{ not json');
    expect(() => loadApTableFromFile(file)).toThrow(/could not read/);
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

describe('isValidRating / compareActionPriority', () => {
  it('accepts integers 1..10 only', () => {
    expect(RATINGS.every(isValidRating)).toBe(true);
    expect([0, 11, 1.5, '5', null, undefined].some(isValidRating)).toBe(false);
  });
  it('orders L < M < H', () => {
    expect(compareActionPriority('L', 'M')).toBeLessThan(0);
    expect(compareActionPriority('H', 'M')).toBeGreaterThan(0);
    expect(compareActionPriority('M', 'M')).toBe(0);
  });
});
