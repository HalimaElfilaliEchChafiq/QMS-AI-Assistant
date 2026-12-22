import { describe, expect, it } from 'vitest';

import { planAuditProgram } from '@kit/quality/audit-program';
import { validatePfmeaRows } from '@kit/quality/pfmea';
import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';

import { DEMO_ACTIONS, DEMO_EIGHT_DS, DEMO_PFMEA, DEMO_REVIEW_DUE, demoAuditRequest, isoDay, isoMonth } from '../demo-workspace';
import { loadCorpus } from '../corpus';

const BASE = new Date('2026-12-22T15:00:00Z');

describe('date helpers', () => {
  it('offsets whole UTC days across month and year ends', () => {
    expect(isoDay(BASE, 0)).toBe('2026-12-22');
    expect(isoDay(BASE, 10)).toBe('2027-01-01');
    expect(isoDay(BASE, -22)).toBe('2026-11-30');
    expect(isoMonth(BASE)).toBe('2026-12');
  });
});

describe('demo actions', () => {
  it('give an Action Priority only to PFMEA actions, and to every one of them', () => {
    for (const a of DEMO_ACTIONS) expect(a.ap !== undefined).toBe(a.source === 'pfmea');
  });

  it('date every done action and include open, overdue and done items', () => {
    for (const a of DEMO_ACTIONS.filter((x) => x.status === 'done')) expect(a.completedInDays).toBeDefined();
    expect(DEMO_ACTIONS.some((a) => a.status !== 'done' && a.dueInDays < 0)).toBe(true);
    expect(new Set(DEMO_ACTIONS.map((a) => a.ap).filter(Boolean))).toEqual(new Set(['H', 'M', 'L']));
  });
});

describe('demo 8D reports', () => {
  it('validate against the application schema', () => {
    for (const d of DEMO_EIGHT_DS) expect(() => EightDReportSchema.parse(d.report(BASE))).not.toThrow();
  });

  it('are closed only when D8 is complete', () => {
    for (const d of DEMO_EIGHT_DS) {
      const report = EightDReportSchema.parse(d.report(BASE));
      const checks = checkEightD(report);
      const complete = checks.every((c) => c.complete);
      expect(d.closedInDays !== undefined).toBe(complete);
    }
  });
});

describe('demo audit programme', () => {
  it('plans every process and covers every clause in scope, with no planning issue', () => {
    const program = planAuditProgram(demoAuditRequest(BASE));
    expect(program.audits.length).toBeGreaterThan(0);
    expect(program.audits.every((a) => a.auditorId !== null)).toBe(true);
    expect(program.issues).toEqual([]);
    expect(program.months[0]).toBe('2026-12');
  });
});

describe('demo review dates', () => {
  it('refer to documents of the demo corpus', () => {
    const ids = new Set(loadCorpus().map((d) => d.id));
    for (const id of Object.keys(DEMO_REVIEW_DUE)) expect(ids.has(id)).toBe(true);
  });
});

describe('demo PFMEA', () => {
  const result = validatePfmeaRows(DEMO_PFMEA.rows);

  it('validates without repair', () => {
    expect(result.invalid).toEqual([]);
    expect(result.firstPassValidRate).toBe(1);
  });

  it('agrees with the Action Priority of every seeded action that cites one of its rows', () => {
    const cited = DEMO_ACTIONS.filter((a) => a.sourceRef.startsWith('PFMEA HSG-100 row '));
    expect(cited.length).toBeGreaterThan(0);
    for (const a of cited) {
      const row = Number(a.sourceRef.split(' ').at(-1));
      expect(result.rows[row - 1]?.actionPriority, a.sourceRef).toBe(a.ap);
    }
  });

  it('shows every Action Priority level', () => {
    expect(new Set(result.rows.map((r) => r.actionPriority))).toEqual(new Set(['H', 'M', 'L']));
  });
});
