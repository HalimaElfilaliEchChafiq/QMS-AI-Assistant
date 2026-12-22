import { describe, expect, it } from 'vitest';

import { type AuditProgram } from '@kit/quality/audit-program';
import { EightDReportSchema } from '@kit/quality/eight-d';

import { type ActionRecord, complaintStatus, coverageHeatmap, daysBetween, reviewsDue, summarizeActions } from '../../lib/cockpit';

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
    action({ title: 'late high', action_priority: 'H', due_date: '2026-12-01' }),
    action({ title: 'high', action_priority: 'H', due_date: '2027-01-05' }),
    action({ title: 'low', action_priority: 'L' }),
    action({ title: 'done high', action_priority: 'H', status: 'done', due_date: '2026-11-01' }),
    action({ title: 'audit late', source: 'audit', action_priority: null, due_date: '2026-12-21' }),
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

  it('lists AP High first, then by due date, actions without AP last', () => {
    expect(summary.list.map((a) => a.title)).toEqual(['late high', 'high', 'due today', 'low', 'audit late']);
  });

  it('handles no actions', () => {
    const empty = summarizeActions([], TODAY);
    expect(empty.open).toBe(0);
    expect(empty.list).toEqual([]);
  });
});

describe('coverageHeatmap', () => {
  const program = {
    standard: 'IATF16949',
    months: ['2026-12', '2027-01'],
    coverage: { clauses: ['8.5.1', '9.2', '10.2'], processIds: ['MCH', 'QA'], cells: {}, uncovered: ['9.2'] },
    audits: [
      { id: 'A1', processId: 'MCH', month: '2027-01', auditorId: 'x', clauses: ['8.5.1'], checklist: [] },
      { id: 'A2', processId: 'MCH', month: '2026-12', auditorId: 'x', clauses: ['8.5.1'], checklist: [] },
      { id: 'A3', processId: 'QA', month: '2026-12', auditorId: 'y', clauses: ['10.2'], checklist: [] },
    ],
    issues: [],
  } as unknown as AuditProgram;
  const map = coverageHeatmap(program, { MCH: 'Machining' });

  it('counts audits per clause and process with their months in order', () => {
    expect(map.cells['8.5.1']!.MCH).toEqual({ audits: 2, months: ['2026-12', '2027-01'] });
    expect(map.cells['10.2']!.QA!.audits).toBe(1);
    expect(map.cells['9.2']).toEqual({});
    expect(map.maxAudits).toBe(2);
  });

  it('names processes and falls back to the id', () => {
    expect(map.processes).toEqual([
      { id: 'MCH', name: 'Machining' },
      { id: 'QA', name: 'QA' },
    ]);
    expect(map.uncovered).toEqual(['9.2']);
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
    expect(reviewsDue(docs, TODAY, 0).map((d) => d.title)).toEqual(['A overdue', 'B overdue']);
  });
});

describe('complaintStatus', () => {
  const report = EightDReportSchema.parse({
    complaint: { reference: 'CC-1', customer: 'Customer', part: 'Part', receivedOn: '2026-12-01' },
    d1Team: { leader: 'Lead', members: [{ name: 'A', role: 'QE' }, { name: 'B', role: 'PE' }] },
    d2Problem: { what: 'w', where: 'w', when: 'w', howMany: '3', howDetected: 'test' },
    d3Containment: [{ action: 'Sort stock', owner: 'A', due: '2026-12-03', verified: true }],
    d4RootCause: null,
    d7Prevention: {},
    d8Closure: {},
  });

  it('reports the first incomplete discipline and the age of an open complaint', () => {
    const status = complaintStatus({ id: 'x', reference: 'CC-1', title: 't', customer: 'Customer', received_on: '2026-12-01', closed_on: null, report }, TODAY);
    expect(status.currentStep).toBe('D4');
    expect(status.completedSteps).toBe(3);
    expect(status.ageDays).toBe(21);
    expect(status.closed).toBe(false);
  });

  it('measures the age of a closed complaint up to its closure', () => {
    const status = complaintStatus({ id: 'x', reference: 'CC-1', title: 't', customer: 'Customer', received_on: '2026-12-01', closed_on: '2026-12-11', report }, TODAY);
    expect(status.ageDays).toBe(10);
    expect(status.closed).toBe(true);
  });
});
