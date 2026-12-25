import { describe, expect, it } from 'vitest';

import {
  describeRecords,
  eventsBehind,
  groupByDay,
  linkedRecords,
  parseRecordLabel,
  plannedActions,
  plannedSource,
  repeatedAction,
  runVerdict,
  sentence,
  splitEightDReferences,
  storedRecords,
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

describe('storedRecords', () => {
  it('keeps the PFMEA id stored next to a label', () => {
    const value = [
      '8D-2026-017',
      { label: 'PFMEA HSG-100 housing line, OP 20 Boring', pfmeaId: 'p-1' },
      { label: 'Action: Check the master part' },
      { label: 42 },
      7,
    ];
    expect(storedRecords(value)).toEqual([
      { label: '8D-2026-017' },
      { label: 'PFMEA HSG-100 housing line, OP 20 Boring', pfmeaId: 'p-1' },
      { label: 'Action: Check the master part' },
    ]);
    expect(linkedRecords(value)).toEqual([
      '8D-2026-017',
      'PFMEA HSG-100 housing line, OP 20 Boring',
      'Action: Check the master part',
    ]);
  });
});

describe('plannedActions', () => {
  it('lists each planned action once with the record that plans it', () => {
    const records = storedRecords([
      {
        label: 'PFMEA ASM-210, Station 30: Screw missing',
        pfmeaId: 'p-2',
        planned: ['Part tracking on station 30', 7],
      },
      {
        label: '8D-2026-014',
        planned: ['part tracking on station 30 ', 'Restart check'],
      },
      '8D-2026-017',
    ]);
    expect(records[0]!.planned).toEqual(['Part tracking on station 30']);
    expect(records[2]!.planned).toBeUndefined();
    expect(plannedActions(records)).toEqual([
      {
        title: 'Part tracking on station 30',
        label: 'PFMEA ASM-210, Station 30: Screw missing',
      },
      { title: 'Restart check', label: '8D-2026-014' },
    ]);
  });

  it('leaves out an action already shown among the supporting records', () => {
    const records = storedRecords([
      { label: '8D-2026-017', planned: ['Replace worn tool', 'Release check'] },
      'Action: Replace worn tool',
    ]);
    expect(plannedActions(records).map((p) => p.title)).toEqual([
      'Release check',
    ]);
  });
});

describe('plannedSource', () => {
  it('shortens a PFMEA label to its step and keeps other labels', () => {
    expect(
      plannedSource(
        'PFMEA HSG-100 housing line, OP 40 O-ring assembly: O-ring twisted or cut',
      ),
    ).toBe('PFMEA, OP 40 O-ring assembly');
    expect(plannedSource('PFMEA Water pump')).toBe('Water pump');
    expect(plannedSource('8D-2026-017')).toBe('8D-2026-017');
  });
});

describe('eventsBehind', () => {
  it('counts each 8D once, whether cited or named by a lesson', () => {
    expect(
      eventsBehind([
        '8D-2026-017',
        'Action: Tool-life counter (lesson from 8D-2026-017)',
        'PFMEA HSG-100 housing line, OP 40 O-ring assembly: O-ring cut',
      ]),
    ).toEqual(['8D-2026-017']);
    expect(
      eventsBehind([
        '8D-2026-014',
        'Action: Part tracking (lesson from 8D-2026-019)',
      ]),
    ).toEqual(['8D-2026-014', '8D-2026-019']);
    expect(eventsBehind(['PFMEA Line, OP 10'])).toEqual([]);
  });
});

describe('linkedRecords', () => {
  it('reads arrays and JSON stored as strings, and ignores anything else', () => {
    expect(linkedRecords(['a', 1, 'b'])).toEqual(['a', 'b']);
    expect(linkedRecords('["a","b"]')).toEqual(['a', 'b']);
    expect(linkedRecords('not json')).toEqual([]);
    expect(linkedRecords(null)).toEqual([]);
  });
});

describe('groupByDay', () => {
  it('groups by the plant calendar day and keeps undated items apart', () => {
    const items = [
      // 23:30 UTC on 22 Dec is 00:30 on 23 Dec in Berlin.
      { id: 1, created_at: '2026-12-22T23:30:00Z' },
      { id: 2, created_at: '2026-12-22T15:00:00Z' },
      { id: 3, created_at: '2026-12-22T08:00:00Z' },
      { id: 4, created_at: '2026-12-20T09:00:00Z' },
      { id: 5, created_at: null },
    ];
    expect(
      groupByDay(items, 'Europe/Berlin').map((g) => [
        g.day,
        g.items.map((i) => i.id),
      ]),
    ).toEqual([
      ['2026-12-23', [1]],
      ['2026-12-22', [2, 3]],
      ['2026-12-20', [4]],
      [null, [5]],
    ]);
    expect(groupByDay(items, 'UTC')[0]).toEqual({
      day: '2026-12-22',
      items: items.slice(0, 3),
    });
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

describe('describeRecords', () => {
  it('counts records by kind in a fixed order', () => {
    expect(
      describeRecords(['PFMEA HSG-100 housing line, OP 40', '8D-2026-017']),
    ).toBe('one 8D report and one PFMEA row');
    expect(
      describeRecords([
        '8D-2026-017',
        '8D-2026-014',
        'Action: Tool-life counter',
        'PFMEA ASM-210, Station 30',
      ]),
    ).toBe('two 8D reports, one PFMEA row and one open action');
  });

  it('names a single kind alone and counts unknown labels', () => {
    expect(describeRecords(['8D-2026-017'])).toBe('one 8D report');
    expect(describeRecords(['Lot 26-1182', 'Lot 26-1183'])).toBe(
      'two other records',
    );
  });
});

describe('runVerdict', () => {
  const lesson = { linked_documents: ['8D-2026-017', 'PFMEA Line, OP 40'] };
  const theme = { linked_documents: ['8D-2026-014', '8D-2026-019'] };

  it('says when every insight rests on a single 8D', () => {
    expect(runVerdict([lesson, lesson], 5)).toBe(
      'No recurring theme across five 8D reports; two lessons to read across.',
    );
  });

  it('counts recurring themes and lessons separately', () => {
    expect(runVerdict([theme, lesson], 5)).toBe(
      'One recurring theme and one lesson to read across.',
    );
    expect(runVerdict([theme, theme], 5)).toBe('Two recurring themes.');
  });

  it('tells risks with no 8D behind them apart from recurring themes', () => {
    const risk = {
      linked_documents: ['PFMEA Line, OP 40', 'Action: Tool-life counter'],
    };
    expect(runVerdict([risk], 5)).toBe(
      'No recurring theme across five 8D reports; one risk with no complaint yet.',
    );
    expect(runVerdict([lesson, risk], 5)).toBe(
      'No recurring theme across five 8D reports; one lesson to read across and one risk with no complaint yet.',
    );
    expect(runVerdict([theme, lesson, risk], 5)).toBe(
      'One recurring theme, one lesson to read across and one risk with no complaint yet.',
    );
  });

  it('says when nothing was found', () => {
    expect(runVerdict([], 5)).toBe(
      'No theme was supported by two or more records.',
    );
  });
});

describe('sentence', () => {
  it('capitalises a sentence that starts with a count word', () => {
    expect(sentence('three themes were dropped.')).toBe(
      'Three themes were dropped.',
    );
    expect(sentence('14 open actions.')).toBe('14 open actions.');
  });
});
