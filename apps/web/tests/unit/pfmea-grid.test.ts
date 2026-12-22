import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AP_TABLE,
  computeActionPriority,
} from '@kit/quality/action-priority';
import { validatePfmeaRows } from '@kit/quality/pfmea';

import {
  apCounts,
  emptyRow,
  fromRaw,
  hasPlannedAction,
  isActionOverdue,
  needsAction,
  parseRating,
  rowActionPriority,
  rowProblems,
  rowRevisedActionPriority,
  rowsToMarkdown,
  toDraft,
  toEditable,
} from '../../lib/pfmea-grid';

const DRAFT = {
  processStep: '20 Drilling',
  processFunction: 'Drill 2 x 8.5 mm holes to position',
  failureMode: 'Hole position out of tolerance',
  failureEffect: 'Bracket cannot be bolted at the customer line',
  failureCause: 'Fixture locating pin worn',
  preventionControl: 'Pin replacement every 20,000 parts',
  detectionControl: 'Go/no-go gauge, 1 part per hour',
  severity: 8,
  occurrence: 4,
  detection: 6,
};

describe('parseRating', () => {
  it('accepts whole numbers from 1 to 10, ignoring surrounding spaces', () => {
    expect(parseRating('1')).toBe(1);
    expect(parseRating(' 10 ')).toBe(10);
  });

  it.each(['', '0', '11', '7.5', '-3', 'abc', '07a', '100'])(
    'rejects %j',
    (value) => {
      expect(parseRating(value)).toBeNull();
    },
  );
});

describe('rowActionPriority', () => {
  it('matches the deterministic AP for every valid rating', () => {
    for (let s = 1; s <= 10; s++) {
      for (let o = 1; o <= 10; o++) {
        for (let d = 1; d <= 10; d++) {
          const row = {
            severity: String(s),
            occurrence: String(o),
            detection: String(d),
          };
          expect(rowActionPriority(row, DEFAULT_AP_TABLE)).toBe(
            computeActionPriority(s, o, d),
          );
        }
      }
    }
  });

  it('is null while any rating is invalid', () => {
    expect(
      rowActionPriority(
        { severity: '8', occurrence: '', detection: '6' },
        DEFAULT_AP_TABLE,
      ),
    ).toBeNull();
    expect(
      rowActionPriority(
        { severity: '11', occurrence: '4', detection: '6' },
        DEFAULT_AP_TABLE,
      ),
    ).toBeNull();
  });
});

describe('rowProblems', () => {
  it('reports nothing for a complete row', () => {
    expect(rowProblems(toEditable(DRAFT, 'a'))).toEqual({});
  });

  it('flags blank required text and bad ratings, but not blank controls', () => {
    const problems = rowProblems(emptyRow('b'));
    expect(Object.keys(problems).sort()).toEqual(
      [
        'detection',
        'failureCause',
        'failureEffect',
        'failureMode',
        'occurrence',
        'processFunction',
        'processStep',
        'severity',
      ].sort(),
    );
    expect(problems.preventionControl).toBeUndefined();
  });
});

describe('needsAction', () => {
  const row = toEditable(DRAFT, 'a');

  it('flags an AP High chain without a prevention or detection action', () => {
    expect(needsAction(row, 'H')).toBe(true);
    expect(
      needsAction(
        { ...row, detectionAction: 'Camera check of O-ring presence' },
        'H',
      ),
    ).toBe(false);
  });

  it('never flags Medium, Low or pending rows', () => {
    expect(needsAction(row, 'M')).toBe(false);
    expect(needsAction(row, 'L')).toBe(false);
    expect(needsAction(row, null)).toBe(false);
  });
});

describe('rowProblems: target date', () => {
  it('accepts a blank or ISO date and rejects anything else', () => {
    const row = toEditable(DRAFT, 'a');
    expect(rowProblems({ ...row, targetDate: '' }).targetDate).toBeUndefined();
    expect(
      rowProblems({ ...row, targetDate: '2027-01-31' }).targetDate,
    ).toBeUndefined();
    expect(rowProblems({ ...row, targetDate: '31/01/2027' }).targetDate).toBe(
      'Use YYYY-MM-DD',
    );
  });
});

describe('toEditable and toDraft', () => {
  it('round-trip a valid row through the server validation unchanged', () => {
    const result = validatePfmeaRows([toDraft(toEditable(DRAFT, 'a'))]);
    expect(result.invalid).toEqual([]);
    expect(result.rows[0]).toEqual({
      ...DRAFT,
      actionPriority: computeActionPriority(8, 4, 6),
    });
  });

  it('round-trip the step 6 actions and leave blank ones out of the stored row', () => {
    const planned = {
      ...toEditable(DRAFT, 'a'),
      preventionAction: ' Add stop-block to PM plan ',
      responsible: 'Tomas Reyes',
      targetDate: '2027-01-31',
      actionStatus: 'open',
    };
    const draft = toDraft(planned);
    expect(draft).toMatchObject({
      preventionAction: 'Add stop-block to PM plan',
      responsible: 'Tomas Reyes',
      targetDate: '2027-01-31',
      actionStatus: 'open',
    });
    expect(draft.detectionAction).toBeUndefined();
    const stored = validatePfmeaRows([JSON.parse(JSON.stringify(draft))])
      .rows[0]!;
    expect(stored).not.toHaveProperty('detectionAction');
    expect(toEditable(stored, 'b')).toMatchObject({
      preventionAction: 'Add stop-block to PM plan',
      detectionAction: '',
      actionStatus: 'open',
    });
  });

  it('trims text and sends unparseable ratings as typed so the server rejects them', () => {
    const draft = toDraft({
      ...toEditable(DRAFT, 'a'),
      failureMode: '  Burr  ',
      detection: '12',
    });
    expect(draft.failureMode).toBe('Burr');
    expect(draft.detection).toBe('12');
    expect(validatePfmeaRows([draft]).invalid).toHaveLength(1);
  });
});

describe('apCounts', () => {
  it('counts each priority and the rows still pending', () => {
    expect(apCounts(['H', 'M', 'H', null, 'L'])).toEqual({
      H: 2,
      M: 1,
      L: 1,
      pending: 1,
    });
  });
});

describe('rowsToMarkdown', () => {
  it('escapes pipes and newlines so a cell cannot break the table', () => {
    const md = rowsToMarkdown([
      { ...DRAFT, failureCause: 'Pin | worn\nbadly', actionPriority: 'H' },
    ]);
    const lines = md.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain('Pin \\| worn badly');
    expect(lines[2]).toMatch(/\| 8 \| 4 \| 6 \| H \|$/);
  });
});

describe('stored row id', () => {
  const ID = '3f2b8c1e-5d4a-4e7b-9c1d-2a6f8e0b7c54';

  it('is kept from the stored row and sent back on save', () => {
    const row = fromRaw({ ...DRAFT, id: ID }, 'k');
    expect(row.id).toBe(ID);
    expect(row.key).toBe('k');
    expect(toDraft(row).id).toBe(ID);
  });

  it('is left out of the draft for a row not saved yet', () => {
    expect(toDraft(emptyRow('k')).id).toBeUndefined();
    expect(toEditable(DRAFT, 'k').id).toBe('');
  });
});

describe('fromRaw', () => {
  it('keeps what a failed model row has, repaired, and leaves the rest blank', () => {
    const row = fromRaw(
      {
        process_step: '30 Deburr',
        failureMode: 'Burr left',
        severity: '11',
        occurrence: 3.0,
        extra: true,
      },
      'k',
    );
    expect(row).toMatchObject({
      key: 'k',
      processStep: '30 Deburr',
      failureMode: 'Burr left',
      severity: '11',
      occurrence: '3',
      failureCause: '',
    });
    expect(rowProblems(row).severity).toBeDefined();
  });

  it('gives an empty row for values that are not objects', () => {
    expect(fromRaw('not a row', 'k')).toEqual(emptyRow('k'));
    expect(fromRaw(null, 'k')).toEqual(emptyRow('k'));
  });
});

describe('results of the action', () => {
  const done = {
    ...toEditable(DRAFT, 'a'),
    detectionAction: 'Gauge every part',
    actionStatus: 'completed',
    actionTaken: 'Go/no-go gauge on every part',
    completionDate: '2027-02-10',
    revisedSeverity: '8',
    revisedOccurrence: '4',
    revisedDetection: '2',
  };

  it('gives the AP after the action only once all three revised ratings are valid', () => {
    expect(rowRevisedActionPriority(done, DEFAULT_AP_TABLE)).toBe(
      computeActionPriority(8, 4, 2),
    );
    expect(
      rowRevisedActionPriority(
        { ...done, revisedDetection: '' },
        DEFAULT_AP_TABLE,
      ),
    ).toBeNull();
  });

  it('accepts blank revised ratings and flags typed ones outside 1 to 10', () => {
    const blank = toEditable(DRAFT, 'b');
    expect(rowProblems(blank).revisedSeverity).toBeUndefined();
    expect(
      rowProblems({ ...blank, revisedSeverity: '0' }).revisedSeverity,
    ).toBe('Whole number 1 to 10');
    expect(
      rowProblems({ ...blank, completionDate: '10/02/2027' }).completionDate,
    ).toBe('Use YYYY-MM-DD');
  });

  it('round-trips the results through the server validation, which recomputes the AP', () => {
    const stored = validatePfmeaRows([toDraft(done)]).rows[0]!;
    expect(stored).toMatchObject({
      actionTaken: 'Go/no-go gauge on every part',
      completionDate: '2027-02-10',
      revisedSeverity: 8,
      revisedOccurrence: 4,
      revisedDetection: 2,
      revisedActionPriority: computeActionPriority(8, 4, 2),
    });
    expect(toEditable(stored, 'c')).toMatchObject({
      revisedSeverity: '8',
      completionDate: '2027-02-10',
    });
  });
});

describe('isActionOverdue', () => {
  const planned = { targetDate: '2026-12-20', actionStatus: 'open' };

  it('is overdue from the day after the target date while the action is still to be done', () => {
    expect(isActionOverdue(planned, '2026-12-20')).toBe(false);
    expect(isActionOverdue(planned, '2026-12-21')).toBe(true);
    expect(
      isActionOverdue(
        { ...planned, actionStatus: 'implementation_pending' },
        '2026-12-22',
      ),
    ).toBe(true);
  });

  it('is never overdue once completed or not implemented, or without a valid date', () => {
    for (const actionStatus of ['completed', 'not_implemented'])
      expect(isActionOverdue({ ...planned, actionStatus }, '2027-01-01')).toBe(
        false,
      );
    expect(
      isActionOverdue({ targetDate: '', actionStatus: 'open' }, '2027-01-01'),
    ).toBe(false);
    expect(
      isActionOverdue(
        { targetDate: '20/12/2026', actionStatus: 'open' },
        '2027-01-01',
      ),
    ).toBe(false);
  });
});

describe('rowProblems on step 6 dates', () => {
  const base = () => toEditable(DRAFT, 'k');

  it('flags an impossible date and a completed action without a date', () => {
    expect(
      rowProblems({ ...base(), targetDate: '2026-02-31' }).targetDate,
    ).toBe('Not a calendar date');
    expect(
      rowProblems({ ...base(), actionStatus: 'completed' }).completionDate,
    ).toMatch(/completion date/);
  });

  it('flags a completion date after today', () => {
    expect(
      rowProblems({ ...base(), completionDate: '2999-01-01' }).completionDate,
    ).toBe('After today');
    expect(
      rowProblems({ ...base(), completionDate: '2020-01-01' }).completionDate,
    ).toBeUndefined();
  });
});

describe('hasPlannedAction', () => {
  it('is false for a row with no step-6 entry', () => {
    expect(hasPlannedAction(emptyRow('a'))).toBe(false);
  });

  it('is true once any step-6 field is filled, whitespace aside', () => {
    expect(hasPlannedAction({ ...emptyRow('a'), responsible: '  ' })).toBe(
      false,
    );
    expect(
      hasPlannedAction({ ...emptyRow('a'), responsible: 'Priya Nair' }),
    ).toBe(true);
    expect(hasPlannedAction({ ...emptyRow('a'), actionStatus: 'open' })).toBe(
      true,
    );
    expect(hasPlannedAction({ ...emptyRow('a'), revisedDetection: '4' })).toBe(
      true,
    );
  });
});
