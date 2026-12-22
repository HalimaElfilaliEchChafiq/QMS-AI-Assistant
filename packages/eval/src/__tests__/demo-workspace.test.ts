import { describe, expect, it } from 'vitest';

import { planAuditProgram } from '@kit/quality/audit-program';
import { validatePfmeaRows } from '@kit/quality/pfmea';
import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';

import { DEMO_ACTIONS, DEMO_EIGHT_DS, DEMO_PFMEAS, DEMO_REVIEW_DUE, withPlannedActions, demoAuditRequest, isoDay, isoMonth } from '../demo-workspace';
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

describe('demo PFMEAs', () => {
  const results = new Map(DEMO_PFMEAS.map((p) => [p.code, validatePfmeaRows(p.rows)]));

  it('validate without repair and have unique codes', () => {
    expect(results.size).toBe(DEMO_PFMEAS.length);
    for (const [code, result] of results) {
      expect(result.invalid, code).toEqual([]);
      expect(result.firstPassValidRate, code).toBe(1);
    }
  });

  it('agree with the Action Priority of every seeded action that cites one of their rows', () => {
    const cited = DEMO_ACTIONS.filter((a) => a.sourceRef.startsWith('PFMEA '));
    expect(cited.length).toBeGreaterThan(0);
    for (const a of cited) {
      const match = /^PFMEA (\S+) row (\d+)$/.exec(a.sourceRef);
      expect(match, a.sourceRef).not.toBeNull();
      const result = results.get(match![1]!);
      expect(result, `${a.sourceRef} cites a PFMEA that is not seeded`).toBeDefined();
      expect(result!.rows[Number(match![2]) - 1]?.actionPriority, a.sourceRef).toBe(a.ap);
    }
  });

  it('record every PFMEA action in step 6 of the row it cites, and validate with it', () => {
    const base = new Date('2026-12-22T00:00:00Z');
    const pfmeaActions = DEMO_ACTIONS.filter((a) => a.source === 'pfmea');
    expect(pfmeaActions.every((a) => a.step6 !== undefined)).toBe(true);
    const planned = DEMO_PFMEAS.flatMap((p) => withPlannedActions(p, base)).filter((r) => r.actionStatus);
    expect(planned).toHaveLength(pfmeaActions.length);
    const row4 = withPlannedActions(DEMO_PFMEAS[0]!, base)[3]!;
    expect(row4).toMatchObject({ detectionAction: 'Add a second bore-gauge check after tool change on OP 20', responsible: 'Tomas Reyes', targetDate: '2026-12-16', actionStatus: 'implementation_pending' });
    expect(row4.preventionAction).toBeUndefined();
    for (const p of DEMO_PFMEAS) expect(validatePfmeaRows(withPlannedActions(p, base)).invalid, p.code).toEqual([]);
  });

  it('show every Action Priority level across the workspace', () => {
    const levels = new Set([...results.values()].flatMap((r) => r.rows.map((row) => row.actionPriority)));
    expect(levels).toEqual(new Set(['H', 'M', 'L']));
  });
});
