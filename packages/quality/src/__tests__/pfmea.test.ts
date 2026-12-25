import { describe, expect, it } from 'vitest';

import {
  COMPLETED_NEEDS_DATE,
  PFMEA_DRAFT_JSON_SCHEMA,
  futureCompletionIssues,
  isCalendarDate,
  repairDraftRow,
  validatePfmeaRows,
  withRowIds,
} from '../pfmea';

const valid = {
  processStep: 'OP20 Press-fit bearing',
  processFunction: 'Press bearing to depth 12.0 +/- 0.1 mm',
  failureMode: 'Bearing pressed short of depth',
  failureEffect: 'Axial play at end of line; noise complaint at customer',
  failureCause: 'Press stroke stop worn',
  preventionControl: 'Weekly stop-block wear check',
  detectionControl: '100 % force-displacement monitoring',
  severity: 7,
  occurrence: 4,
  detection: 3,
};

describe('validatePfmeaRows', () => {
  it('accepts a valid row and computes AP deterministically', () => {
    const result = validatePfmeaRows([valid]);
    expect(result.invalid).toEqual([]);
    expect(result.rows[0]!.actionPriority).toBe('M');
    expect(result.firstPassValidRate).toBe(1);
  });

  it('ignores an AP proposed by the model', () => {
    const result = validatePfmeaRows([{ ...valid, actionPriority: 'L' }]);
    expect(result.rows[0]!.actionPriority).toBe('M');
  });

  it('repairs numeric strings and snake_case keys, and counts them as repaired', () => {
    const raw = {
      process_step: valid.processStep,
      process_function: valid.processFunction,
      failure_mode: valid.failureMode,
      failure_effect: valid.failureEffect,
      failure_cause: valid.failureCause,
      severity: '9',
      occurrence: '8.0',
      detection: 2,
    };
    const result = validatePfmeaRows([raw]);
    expect(result.invalid).toEqual([]);
    expect(result.repairedIndexes).toEqual([0]);
    expect(result.rows[0]).toMatchObject({
      severity: 9,
      occurrence: 8,
      actionPriority: 'H',
    });
    expect(result.firstPassValidRate).toBe(0);
  });

  it('never clamps an out-of-range rating: the row is flagged', () => {
    const result = validatePfmeaRows([
      { ...valid, severity: 11 },
      { ...valid, detection: 0 },
    ]);
    expect(result.rows).toEqual([]);
    expect(result.invalid.map((i) => i.issues[0]!.path)).toEqual([
      'severity',
      'detection',
    ]);
  });

  it('flags non-integer ratings and empty text fields', () => {
    const result = validatePfmeaRows([
      { ...valid, occurrence: 4.5 },
      { ...valid, failureMode: '   ' },
    ]);
    expect(result.invalid).toHaveLength(2);
    expect(result.invalid[1]!.issues[0]!.path).toBe('failureMode');
  });

  it('flags non-object rows without throwing', () => {
    const result = validatePfmeaRows([null, 'row', [1, 2]]);
    expect(result.invalid).toHaveLength(3);
    expect(result.firstPassValidRate).toBe(0);
  });

  it('defaults missing control fields to empty strings', () => {
    const { preventionControl: _p, detectionControl: _d, ...rest } = valid;
    const result = validatePfmeaRows([rest]);
    expect(result.rows[0]).toMatchObject({
      preventionControl: '',
      detectionControl: '',
    });
  });

  it('reports a zero first-pass rate for an empty input', () => {
    expect(validatePfmeaRows([]).firstPassValidRate).toBe(0);
  });

  it('computes the first-pass rate over mixed input', () => {
    const result = validatePfmeaRows([
      valid,
      { ...valid, severity: '5' },
      { ...valid, severity: 0 },
      valid,
    ]);
    expect(result.firstPassValidRate).toBe(0.5);
    expect(result.rows).toHaveLength(3);
  });
});

describe('optimization fields (step 6)', () => {
  const planned = {
    preventionAction: 'Add stop-block to PM plan',
    detectionAction: '',
    responsible: 'Tomas Reyes',
    targetDate: '2027-01-31',
    actionStatus: 'open',
  };

  it('are optional, and kept when present', () => {
    expect(
      validatePfmeaRows([valid]).rows[0]!.preventionAction,
    ).toBeUndefined();
    const row = validatePfmeaRows([{ ...valid, ...planned }]).rows[0]!;
    expect(row).toMatchObject(planned);
  });

  it('accept blanks for the date and status', () => {
    expect(
      validatePfmeaRows([{ ...valid, targetDate: '', actionStatus: '' }])
        .invalid,
    ).toEqual([]);
  });

  it('reject a date that is not YYYY-MM-DD and an unknown status', () => {
    const result = validatePfmeaRows([
      { ...valid, targetDate: '31/01/2027' },
      { ...valid, actionStatus: 'done' },
    ]);
    expect(result.invalid.map((i) => i.issues[0]!.path)).toEqual([
      'targetDate',
      'actionStatus',
    ]);
  });

  it('are never requested from the model', () => {
    const required = PFMEA_DRAFT_JSON_SCHEMA.properties.rows.items
      .required as readonly string[];
    for (const field of Object.keys(planned))
      expect(required).not.toContain(field);
  });
});

describe('repairDraftRow', () => {
  it('returns non-objects unchanged', () => {
    expect(repairDraftRow(null)).toBeNull();
    expect(repairDraftRow(3)).toBe(3);
  });
  it('does not coerce non-numeric strings', () => {
    expect(repairDraftRow({ severity: 'high' })).toEqual({ severity: 'high' });
  });
  it('converts numeric text fields to strings', () => {
    expect(repairDraftRow({ processStep: 20 })).toEqual({ processStep: '20' });
  });
});

describe('PFMEA_DRAFT_JSON_SCHEMA', () => {
  it('constrains ratings to integers 1..10', () => {
    const item = PFMEA_DRAFT_JSON_SCHEMA.properties.rows.items;
    expect(item.properties).toMatchObject({
      severity: { type: 'integer', minimum: 1, maximum: 10 },
    });
    expect(item.required).toContain('failureCause');
  });

  it('closes every object for OpenAI strict mode', () => {
    expect(PFMEA_DRAFT_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(
      PFMEA_DRAFT_JSON_SCHEMA.properties.rows.items.additionalProperties,
    ).toBe(false);
    const item = PFMEA_DRAFT_JSON_SCHEMA.properties.rows.items;
    expect([...item.required].sort()).toEqual(
      Object.keys(item.properties).sort(),
    );
  });
});

describe('validatePfmeaRows: results of the action', () => {
  it('computes the AP after the action from the revised ratings with the same table', () => {
    const { rows } = validatePfmeaRows([
      {
        ...valid,
        severity: 9,
        occurrence: 5,
        detection: 6,
        revisedSeverity: 9,
        revisedOccurrence: 2,
        revisedDetection: 2,
      },
    ]);
    expect(rows[0]!.actionPriority).toBe('H');
    expect(rows[0]!.revisedActionPriority).toBe('L');
  });

  it('leaves the AP after the action out until all three revised ratings are set', () => {
    const { rows } = validatePfmeaRows([
      { ...valid, revisedSeverity: 7, revisedOccurrence: 2 },
    ]);
    expect(rows[0]).not.toHaveProperty('revisedActionPriority');
  });

  it('rejects a revised rating outside 1 to 10 and a malformed completion date', () => {
    expect(
      validatePfmeaRows([{ ...valid, revisedDetection: 11 }]).invalid,
    ).toHaveLength(1);
    expect(
      validatePfmeaRows([{ ...valid, completionDate: '10/02/2027' }]).invalid,
    ).toHaveLength(1);
  });
});

describe('row ids', () => {
  const ID = '3f2b8c1e-5d4a-4e7b-9c1d-2a6f8e0b7c54';

  it('keeps a valid row id through validation', () => {
    const { rows } = validatePfmeaRows([{ ...valid, id: ID }]);
    expect(rows[0]?.id).toBe(ID);
  });

  it('drops an id that is not a UUID instead of rejecting the row', () => {
    const { rows, invalid, repairedIndexes } = validatePfmeaRows([
      { ...valid, id: '1' },
      { ...valid, id: 7 },
    ]);
    expect(invalid).toEqual([]);
    expect(repairedIndexes).toEqual([0, 1]);
    expect(rows.map((r) => r.id)).toEqual([undefined, undefined]);
  });

  it('keeps existing ids and gives new rows a fresh one', () => {
    let n = 0;
    const next = () => `new-${++n}`;
    const out = withRowIds([{ id: 'a' }, {}, { id: 'b' }, {}], next);
    expect(out.map((r) => r.id)).toEqual(['a', 'new-1', 'b', 'new-2']);
  });

  it('gives a duplicated id to the first row only', () => {
    let n = 0;
    const out = withRowIds([{ id: 'a' }, { id: 'a' }], () => `new-${++n}`);
    expect(out.map((r) => r.id)).toEqual(['a', 'new-1']);
  });

  it('generates distinct UUIDs by default', () => {
    const out = withRowIds([{}, {}, {}]);
    expect(new Set(out.map((r) => r.id)).size).toBe(3);
    for (const row of out) expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('does not change the rows it is given', () => {
    const input = [{ id: undefined as string | undefined, x: 1 }];
    withRowIds(input);
    expect(input[0]?.id).toBeUndefined();
  });
});

describe('step 6 dates', () => {
  it('accepts real calendar dates only', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2026-02-29')).toBe(false);
    expect(isCalendarDate('2026-02-31')).toBe(false);
    expect(isCalendarDate('2026-13-01')).toBe(false);
    expect(isCalendarDate('2026-1-01')).toBe(false);
  });

  it('flags an impossible target date', () => {
    const { invalid } = validatePfmeaRows([
      { ...valid, targetDate: '2026-02-31' },
    ]);
    expect(invalid[0]?.issues[0]).toMatchObject({
      path: 'targetDate',
      message: 'Not a calendar date',
    });
  });

  it('needs a completion date when the action is completed', () => {
    const { invalid, rows } = validatePfmeaRows([
      { ...valid, actionStatus: 'completed' },
      { ...valid, actionStatus: 'completed', completionDate: '2026-12-01' },
    ]);
    expect(invalid.map((r) => r.index)).toEqual([0]);
    expect(invalid[0]?.issues[0]).toMatchObject({
      path: 'completionDate',
      message: COMPLETED_NEEDS_DATE,
    });
    expect(rows).toHaveLength(1);
  });

  it('reads stored rows saved before the cross-field and calendar rules', () => {
    const earlyRow = {
      ...valid,
      actionStatus: 'completed',
      targetDate: '2026-02-31',
    };
    expect(validatePfmeaRows([earlyRow]).invalid).toHaveLength(1);
    const stored = validatePfmeaRows([earlyRow], undefined, 'stored');
    expect(stored.invalid).toEqual([]);
    expect(stored.rows[0]?.actionPriority).toBeDefined();
    expect(
      validatePfmeaRows([{ ...valid, severity: 11 }], undefined, 'stored')
        .invalid,
    ).toHaveLength(1);
  });

  it('reports completion dates after today', () => {
    expect(
      futureCompletionIssues(
        [
          { completionDate: '2026-12-22' },
          { completionDate: '2026-12-23' },
          { completionDate: undefined },
        ],
        '2026-12-22',
      ),
    ).toEqual([
      {
        index: 1,
        path: 'completionDate',
        message: 'Completion date 2026-12-23 is after today',
      },
    ]);
  });
});
