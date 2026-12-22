import { describe, expect, it } from 'vitest';

import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';

import {
  issueLabel,
  newEightDSchema,
  orphanImplementations,
  pruneBlankRows,
  removeD5Action,
} from '../../lib/eight-d-forms';

const base = EightDReportSchema.parse({
  complaint: {
    reference: '8D-2026-019',
    customer: 'Northwind Motors',
    part: 'HSG-100',
    receivedOn: '2026-12-18',
  },
  d1Team: {
    leader: 'Maya Okafor',
    members: [{ name: 'Jonas Weber', role: 'Process engineer' }],
  },
  d2Problem: { what: 'Bore above tolerance' },
  d5Actions: [
    {
      action: 'A: tool life counter',
      owner: 'Jonas Weber',
      due: '2027-01-10',
      addresses: 'occurrence',
    },
    {
      action: 'B: master part at shift start',
      owner: 'Priya Nair',
      due: '2027-01-12',
      addresses: 'escape',
    },
    {
      action: 'C: update control plan',
      owner: 'Tomas Reyes',
      due: '2027-01-15',
      addresses: 'escape',
    },
  ],
  d6Implementation: [
    {
      actionIndex: 1,
      implementedOn: '2027-01-11',
      effectiveness: 'B evidence',
    },
    {
      actionIndex: 2,
      implementedOn: '2027-01-14',
      effectiveness: 'C evidence',
    },
  ],
  d7Prevention: {},
  d8Closure: {},
});

describe('removeD5Action', () => {
  it('keeps every D6 record attached to the same action after a removal', () => {
    const next = removeD5Action(base, 0);
    expect(next.d5Actions.map((a) => a.action[0])).toEqual(['B', 'C']);
    expect(next.d6Implementation).toEqual([
      {
        actionIndex: 0,
        implementedOn: '2027-01-11',
        effectiveness: 'B evidence',
      },
      {
        actionIndex: 1,
        implementedOn: '2027-01-14',
        effectiveness: 'C evidence',
      },
    ]);
    expect(orphanImplementations(next)).toEqual([]);
    expect(
      checkEightD(next)
        .find((c) => c.discipline === 'D6')
        ?.gaps.join(' '),
    ).not.toMatch(/does not exist/);
  });

  it('drops the record of the removed action', () => {
    const next = removeD5Action(base, 1);
    expect(next.d6Implementation).toEqual([
      {
        actionIndex: 1,
        implementedOn: '2027-01-14',
        effectiveness: 'C evidence',
      },
    ]);
    expect(next.d5Actions[1]?.action).toMatch(/^C/);
  });

  it('leaves the original report untouched', () => {
    removeD5Action(base, 0);
    expect(base.d5Actions).toHaveLength(3);
    expect(base.d6Implementation[0]?.actionIndex).toBe(1);
  });
});

describe('orphanImplementations', () => {
  it('finds records that point past the last action', () => {
    const broken = { ...base, d5Actions: base.d5Actions.slice(0, 2) };
    expect(orphanImplementations(broken)).toEqual([
      {
        actionIndex: 2,
        implementedOn: '2027-01-14',
        effectiveness: 'C evidence',
      },
    ]);
  });
});

describe('pruneBlankRows', () => {
  it('drops untouched team members and containment rows, keeps filled ones', () => {
    const withBlanks = {
      ...base,
      d1Team: {
        ...base.d1Team,
        members: [...base.d1Team.members, { name: ' ', role: '' }],
      },
      d3Containment: [
        { action: '', owner: '', due: '2026-12-18', verified: false },
        {
          action: 'Sort lot 26-1182',
          owner: 'Jonas Weber',
          due: '2026-12-19',
          verified: true,
        },
      ],
    };
    const pruned = pruneBlankRows(withBlanks);
    expect(pruned.d1Team.members).toEqual(base.d1Team.members);
    expect(pruned.d3Containment.map((a) => a.action)).toEqual([
      'Sort lot 26-1182',
    ]);
    expect(EightDReportSchema.safeParse(pruned).success).toBe(true);
    expect(EightDReportSchema.safeParse(withBlanks).success).toBe(false);
  });

  it('keeps D5 actions so D6 indexes stay valid', () => {
    const withBlankAction = {
      ...base,
      d5Actions: [
        ...base.d5Actions,
        {
          action: '',
          owner: '',
          due: '2027-01-20',
          addresses: 'occurrence' as const,
        },
      ],
    };
    expect(pruneBlankRows(withBlankAction).d5Actions).toHaveLength(4);
  });
});

describe('newEightDSchema', () => {
  const valid = {
    reference: '8D-2026-020',
    title: 'Burr on bracket edge',
    customer: 'Calder Trucks',
    part: 'BR-100',
    receivedOn: '2026-12-20',
  };

  it('accepts a real date and rejects impossible ones', () => {
    expect(newEightDSchema.safeParse(valid).success).toBe(true);
    for (const receivedOn of ['2026-13-45', '2026-02-30', '20-12-2026']) {
      expect(newEightDSchema.safeParse({ ...valid, receivedOn }).success).toBe(
        false,
      );
    }
  });
});

describe('issueLabel', () => {
  it('names the discipline, the row and the field', () => {
    expect(issueLabel('d5Actions.0.action')).toBe(
      'D5 Corrective actions, row 1, action',
    );
    expect(issueLabel('d6Implementation.2.implementedOn')).toBe(
      'D6 Implementation, row 3, implemented on',
    );
    expect(issueLabel('d8Closure.closedOn')).toBe('D8 Closure, closed on');
  });

  it('falls back to readable words for unknown paths', () => {
    expect(issueLabel('')).toBe('Report');
    expect(issueLabel('extraField')).toBe('extra field');
  });
});
