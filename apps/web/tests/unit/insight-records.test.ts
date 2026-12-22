import { describe, expect, it } from 'vitest';

import {
  groupByDay,
  linkedRecords,
  parseRecordLabel,
  repeatedAction,
  splitEightDReferences,
} from '~/lib/insight-records';

describe('parseRecordLabel', () => {
  it('recognises the three labels buildEvidence writes', () => {
    expect(parseRecordLabel('8D-2026-017')).toEqual({
      kind: '8D',
      text: '8D-2026-017',
    });
    expect(parseRecordLabel('8D CC-2026-014')).toEqual({
      kind: '8D',
      text: 'CC-2026-014',
    });
    expect(parseRecordLabel('Action: Train new operators')).toEqual({
      kind: 'Action',
      text: 'Train new operators',
    });
    expect(
      parseRecordLabel('PFMEA HSG-100 housing line, OP 20 Boring'),
    ).toEqual({ kind: 'PFMEA', text: 'HSG-100 housing line, OP 20 Boring' });
  });

  it('keeps an unknown label whole', () => {
    expect(parseRecordLabel('Audit finding 3')).toEqual({
      kind: null,
      text: 'Audit finding 3',
    });
  });
});

describe('linkedRecords', () => {
  it('reads arrays and legacy JSON strings, and ignores anything else', () => {
    expect(linkedRecords(['a', 1, 'b'])).toEqual(['a', 'b']);
    expect(linkedRecords('["a","b"]')).toEqual(['a', 'b']);
    expect(linkedRecords('not json')).toEqual([]);
    expect(linkedRecords(null)).toEqual([]);
  });
});

describe('groupByDay', () => {
  it('starts a new group when the local day changes and keeps undated items apart', () => {
    const at = (y: number, m: number, d: number, h: number) =>
      new Date(y, m - 1, d, h).toISOString();
    const items = [
      { id: 1, created_at: at(2026, 12, 22, 15) },
      { id: 2, created_at: at(2026, 12, 22, 9) },
      { id: 3, created_at: at(2026, 12, 20, 9) },
      { id: 4, created_at: null },
    ];
    expect(
      groupByDay(items).map((g) => [g.day, g.items.map((i) => i.id)]),
    ).toEqual([
      ['2026-12-22', [1, 2]],
      ['2026-12-20', [3]],
      [null, [4]],
    ]);
  });
});

describe('splitEightDReferences', () => {
  it('cuts the text around each 8D reference', () => {
    expect(
      splitEightDReferences('Saved 8D 8D-2026-017 (D4), see 8D-2026-019'),
    ).toEqual([
      { kind: 'text', text: 'Saved 8D ' },
      { kind: '8D', reference: '8D-2026-017' },
      { kind: 'text', text: ' (D4), see ' },
      { kind: '8D', reference: '8D-2026-019' },
    ]);
  });

  it('returns plain text unchanged and ignores look-alikes', () => {
    expect(splitEightDReferences('Re-indexed PR-QA-15')).toEqual([
      { kind: 'text', text: 'Re-indexed PR-QA-15' },
    ]);
    expect(splitEightDReferences('X8D-2026-017 and 8D-26-1')).toEqual([
      { kind: 'text', text: 'X8D-2026-017 and 8D-26-1' },
    ]);
    expect(splitEightDReferences('')).toEqual([]);
  });
});

describe('repeatedAction', () => {
  const linked = [
    '8D-2026-019',
    'Action: Torque-angle monitoring on the cover screws (station 30)',
    'Action: Add leak-test master part verification at shift start',
  ];

  it('names the cited action a recommendation restates', () => {
    expect(
      repeatedAction(
        'Implement automated torque-angle monitoring on Station 30 for the cover screws',
        linked,
      ),
    ).toBe('Torque-angle monitoring on the cover screws (station 30)');
  });

  it('returns null for a recommendation that goes beyond the cited actions', () => {
    expect(
      repeatedAction(
        'Fit a tool-life counter to every O-ring insertion tool',
        linked,
      ),
    ).toBeNull();
  });

  it('ignores 8D and PFMEA records and empty titles', () => {
    expect(repeatedAction('8D 2026 019 review', ['8D-2026-019'])).toBeNull();
    expect(repeatedAction('anything', ['Action: a b'])).toBeNull();
  });
});
