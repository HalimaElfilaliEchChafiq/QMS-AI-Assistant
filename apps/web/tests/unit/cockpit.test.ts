import { describe, expect, it } from 'vitest';

import { type AuditProgram } from '@kit/quality/audit-program';
import { EightDReportSchema } from '@kit/quality/eight-d';

import {
  type ActionRecord,
  type CoverageHeatmap,
  actionsByOwner,
  clauseChapter,
  compareComplaints,
  complaintStatus,
  coverageHeatmap,
  daysBetween,
  heatmapByChapter,
  processesByRisk,
  reviewDaysOverdue,
  reviewsDue,
  summarizeActions,
} from '../../lib/cockpit';

const TODAY = '2026-12-22';

const action = (over: Partial<ActionRecord>): ActionRecord => ({
  id: over.title ?? 'a',
  title: 'Action',
  process: 'Machining',
  source: 'pfmea',
  source_ref: null,
  action_priority: 'M',
  owner_name: 'Owner',
  due_date: '2027-01-10',
  status: 'open',
  ...over,
});

describe('daysBetween', () => {
  it('counts whole days in both directions', () => {
    expect(daysBetween('2026-12-22', '2027-01-01')).toBe(10);
    expect(daysBetween('2026-12-22', '2026-12-20')).toBe(-2);
  });
});

describe('summarizeActions', () => {
  const actions = [
    action({
      title: 'late high',
      action_priority: 'H',
      due_date: '2026-12-01',
    }),
    action({ title: 'high', action_priority: 'H', due_date: '2027-01-05' }),
    action({ title: 'low', action_priority: 'L' }),
    action({
      title: 'done high',
      action_priority: 'H',
      status: 'done',
      due_date: '2026-11-01',
    }),
    action({
      title: 'audit late',
      source: 'audit',
      action_priority: null,
      due_date: '2026-12-21',
    }),
    action({ title: 'due today', action_priority: 'M', due_date: TODAY }),
  ];
  const summary = summarizeActions(actions, TODAY);

  it('counts open and overdue actions, ignoring done ones; due today is not overdue', () => {
    expect(summary.open).toBe(5);
    expect(summary.overdue).toBe(2);
    expect(summary.byPriority.H).toEqual({ open: 2, overdue: 1 });
    expect(summary.byPriority.M).toEqual({ open: 1, overdue: 0 });
    expect(summary.byPriority.L).toEqual({ open: 1, overdue: 0 });
    expect(summary.withoutPriority).toEqual({ open: 1, overdue: 1 });
  });

  it('lists overdue actions first, then AP High first and by due date, actions without AP last', () => {
    expect(summary.list.map((a) => a.title)).toEqual([
      'late high',
      'audit late',
      'high',
      'due today',
      'low',
    ]);
  });

  it('puts the most overdue action first, whatever its AP', () => {
    const list = summarizeActions(
      [
        action({
          title: 'H, 2 d late',
          action_priority: 'H',
          due_date: '2026-12-20',
        }),
        action({
          title: 'no AP, 14 d late',
          action_priority: null,
          due_date: '2026-12-08',
        }),
      ],
      TODAY,
    ).list.map((a) => a.title);
    expect(list).toEqual(['no AP, 14 d late', 'H, 2 d late']);
  });

  it('handles no actions', () => {
    const empty = summarizeActions([], TODAY);
    expect(empty.open).toBe(0);
    expect(empty.list).toEqual([]);
  });
});

describe('reviewDaysOverdue', () => {
  it('counts the days past the review date and nothing before it', () => {
    expect(reviewDaysOverdue('2026-12-17', TODAY)).toBe(5);
    expect(reviewDaysOverdue(TODAY, TODAY)).toBeNull();
    expect(reviewDaysOverdue('2027-01-10', TODAY)).toBeNull();
    expect(reviewDaysOverdue(null, TODAY)).toBeNull();
    expect(reviewDaysOverdue(undefined, TODAY)).toBeNull();
  });
});

describe('processesByRisk', () => {
  it('puts high-risk processes first and keeps the request order within a level', () => {
    const order = processesByRisk([
      { id: 'mgmt', risk: 'medium' as const },
      { id: 'hr', risk: 'low' as const },
      { id: 'mch', risk: 'high' as const },
      { id: 'eng', risk: 'medium' as const },
      { id: 'asm', risk: 'high' as const },
    ]).map((p) => p.id);
    expect(order).toEqual(['mch', 'asm', 'mgmt', 'eng', 'hr']);
  });
});

describe('coverageHeatmap', () => {
  const program = {
    standard: 'IATF16949',
    months: ['2026-12', '2027-01'],
    coverage: {
      clauses: ['8.5.1', '9.2', '10.2'],
      processIds: ['MCH', 'QA'],
      cells: {},
      uncovered: ['9.2'],
    },
    audits: [
      {
        id: 'A1',
        processId: 'MCH',
        month: '2027-01',
        auditorId: 'x',
        clauses: ['8.5.1'],
        checklist: [],
      },
      {
        id: 'A2',
        processId: 'MCH',
        month: '2026-12',
        auditorId: 'x',
        clauses: ['8.5.1'],
        checklist: [],
      },
      {
        id: 'A3',
        processId: 'QA',
        month: '2026-12',
        auditorId: 'y',
        clauses: ['10.2'],
        checklist: [],
      },
    ],
    issues: [],
  } as unknown as AuditProgram;
  const map = coverageHeatmap(program, [{ id: 'MCH', name: 'Machining' }]);

  it('counts audits per clause and process with their months in order', () => {
    expect(map.cells['8.5.1']!.MCH).toEqual({
      audits: 2,
      months: ['2026-12', '2027-01'],
    });
    expect(map.cells['10.2']!.QA!.audits).toBe(1);
    expect(map.cells['9.2']).toEqual({});
    expect(map.maxAudits).toBe(2);
  });

  it('orders processes like the programme request, not by id', () => {
    const ordered = coverageHeatmap(program, [
      { id: 'QA', name: 'Quality assurance' },
      { id: 'MCH', name: 'Machining' },
    ]);
    expect(ordered.processes.map((p) => p.id)).toEqual(['QA', 'MCH']);
  });

  it('keeps the given order for ids that look like integers', () => {
    const numeric = {
      ...program,
      audits: program.audits.map((a) => ({
        ...a,
        processId: a.processId === 'MCH' ? '2' : '10',
      })),
      coverage: { ...program.coverage, processIds: ['2', '10'] },
    } as AuditProgram;
    const ordered = coverageHeatmap(numeric, [
      { id: '10', name: 'Quality assurance' },
      { id: '2', name: 'Machining' },
    ]);
    expect(ordered.processes.map((p) => p.id)).toEqual(['10', '2']);
  });

  it('names processes and falls back to the id', () => {
    expect(map.processes).toEqual([
      { id: 'MCH', name: 'Machining' },
      { id: 'QA', name: 'QA' },
    ]);
    expect(map.uncovered).toEqual(['9.2']);
  });
});

describe('heatmapByChapter', () => {
  const map: CoverageHeatmap = {
    clauses: ['7.1.5', '7.2', '8.3', '8.5.1'],
    processes: [
      { id: 'MCH', name: 'Machining' },
      { id: 'ENG', name: 'Engineering' },
    ],
    cells: {
      '7.1.5': { MCH: { audits: 2, months: ['2027-01', '2027-07'] } },
      '7.2': {
        MCH: { audits: 2, months: ['2027-01', '2027-07'] },
        ENG: { audits: 1, months: ['2027-03'] },
      },
      '8.3': {},
      '8.5.1': { MCH: { audits: 1, months: ['2027-04'] } },
    },
    uncovered: ['8.3'],
    maxAudits: 2,
  };
  const rolled = heatmapByChapter(map);

  it('takes the chapter from the first number of the clause', () => {
    expect(clauseChapter('8.5.1.1')).toBe('8');
    expect(clauseChapter('10')).toBe('10');
  });

  it('keeps chapters in clause order and counts their clauses', () => {
    expect(rolled.map.clauses).toEqual(['7', '8']);
    expect(rolled.clauseCount).toEqual({ '7': 2, '8': 2 });
    expect(rolled.uncoveredCount).toEqual({ '7': 0, '8': 1 });
    expect(rolled.map.uncovered).toEqual(['8']);
  });

  it('counts distinct audit months, not the sum of clause cells', () => {
    expect(rolled.map.cells['7']!.MCH).toEqual({
      audits: 2,
      months: ['2027-01', '2027-07'],
    });
    expect(rolled.map.cells['7']!.ENG).toEqual({
      audits: 1,
      months: ['2027-03'],
    });
    expect(rolled.map.cells['8']!.MCH).toEqual({
      audits: 1,
      months: ['2027-04'],
    });
    expect(rolled.map.cells['8']!.ENG).toBeUndefined();
    expect(rolled.map.maxAudits).toBe(2);
  });
});

describe('reviewsDue', () => {
  const docs = [
    { id: '1', title: 'B overdue', review_due: '2026-12-10', owner: null },
    { id: '2', title: 'soon', review_due: '2027-01-05', owner: 'QA' },
    { id: '3', title: 'far', review_due: '2027-06-01', owner: null },
    { id: '4', title: 'A overdue', review_due: '2026-12-10', owner: null },
  ];

  it('keeps overdue and due-soon documents, most urgent first', () => {
    const due = reviewsDue(docs, TODAY);
    expect(due.map((d) => d.title)).toEqual(['A overdue', 'B overdue', 'soon']);
    expect(due[0]!.daysLeft).toBe(-12);
    expect(due[2]!.daysLeft).toBe(14);
  });

  it('respects the horizon', () => {
    expect(reviewsDue(docs, TODAY, 0).map((d) => d.title)).toEqual([
      'A overdue',
      'B overdue',
    ]);
  });
});

describe('complaintStatus', () => {
  const report = EightDReportSchema.parse({
    complaint: {
      reference: 'CC-1',
      customer: 'Customer',
      part: 'Part',
      receivedOn: '2026-12-01',
    },
    d1Team: {
      leader: 'Lead',
      members: [
        { name: 'A', role: 'QE' },
        { name: 'B', role: 'PE' },
      ],
    },
    d2Problem: {
      what: 'w',
      where: 'w',
      when: 'w',
      howMany: '3',
      howDetected: 'test',
    },
    d3Containment: [
      { action: 'Sort stock', owner: 'A', due: '2026-12-03', verified: true },
    ],
    d4RootCause: null,
    d7Prevention: {},
    d8Closure: {},
  });

  it('reports the first incomplete discipline and the age of an open complaint', () => {
    const status = complaintStatus(
      {
        id: 'x',
        reference: 'CC-1',
        title: 't',
        customer: 'Customer',
        received_on: '2026-12-01',
        closed_on: null,
        report,
      },
      TODAY,
    );
    expect(status.currentStep).toBe('D4');
    expect(status.completedSteps).toBe(3);
    expect(status.ageDays).toBe(21);
    expect(status.closed).toBe(false);
  });

  it('measures the age of a closed complaint up to its closure', () => {
    const status = complaintStatus(
      {
        id: 'x',
        reference: 'CC-1',
        title: 't',
        customer: 'Customer',
        received_on: '2026-12-01',
        closed_on: '2026-12-11',
        report,
      },
      TODAY,
    );
    expect(status.ageDays).toBe(10);
    expect(status.closed).toBe(true);
  });
});

describe('actionsByOwner', () => {
  it('counts open and overdue actions per owner, most overdue first, ignoring done ones', () => {
    const owners = actionsByOwner(
      [
        action({ title: 'a', owner_name: 'Priya', due_date: '2027-01-05' }),
        action({ title: 'b', owner_name: 'Tomas', due_date: '2026-12-16' }),
        action({ title: 'c', owner_name: 'Tomas', due_date: '2026-12-20' }),
        action({ title: 'd', owner_name: 'Jonas', due_date: '2026-12-21' }),
        action({
          title: 'e',
          owner_name: 'Priya',
          due_date: '2026-12-01',
          status: 'done',
        }),
      ],
      TODAY,
    );
    expect(owners).toEqual([
      { owner: 'Tomas', open: 2, overdue: 2, oldestOverdueDays: 6 },
      { owner: 'Jonas', open: 1, overdue: 1, oldestOverdueDays: 1 },
      { owner: 'Priya', open: 1, overdue: 0, oldestOverdueDays: 0 },
    ]);
  });

  it('does not count an action due today as overdue', () => {
    expect(
      actionsByOwner([action({ due_date: TODAY })], TODAY)[0]!.overdue,
    ).toBe(0);
  });
});

describe('compareComplaints', () => {
  it('lists open complaints first, however old, then the newest', () => {
    const list = [
      { id: 'closed-new', closed: true, receivedOn: '2026-12-20' },
      { id: 'open-old', closed: false, receivedOn: '2026-03-01' },
      { id: 'open-new', closed: false, receivedOn: '2026-12-10' },
      { id: 'closed-old', closed: true, receivedOn: '2026-01-05' },
    ];
    expect([...list].sort(compareComplaints).map((c) => c.id)).toEqual([
      'open-new',
      'open-old',
      'closed-new',
      'closed-old',
    ]);
  });
});
