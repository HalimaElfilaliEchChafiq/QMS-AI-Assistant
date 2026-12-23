import { describe, expect, it } from 'vitest';

import { computeActionPriority } from '@kit/quality/action-priority';
import { planAuditProgram } from '@kit/quality/audit-program';
import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';
import { validatePfmeaRows } from '@kit/quality/pfmea';

import { loadCorpus } from '../corpus';
import { DEMO_EMAIL_DOMAIN, DEMO_USERS } from '../demo-seed';
import {
  DEMO_ACTIONS,
  DEMO_AUDIT_TRAIL,
  DEMO_EIGHT_DS,
  DEMO_PFMEAS,
  DEMO_REVIEW_DUE,
  demoAuditRequest,
  isoDay,
  isoMonth,
  pfmeaCitation,
  seedAuditTrail,
  trailTime,
  withPlannedActions,
} from '../demo-workspace';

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
    for (const a of DEMO_ACTIONS)
      expect(a.ap !== undefined).toBe(a.source === 'pfmea');
  });

  it('carry the Action Priority computed for the PFMEA row they cite', () => {
    for (const a of DEMO_ACTIONS.filter((x) => x.source === 'pfmea')) {
      const match = /^PFMEA (\S+) row (\d+)$/.exec(a.sourceRef ?? '');
      expect(match, a.title).not.toBeNull();
      const pfmea = DEMO_PFMEAS.find((p) => p.code === match![1]);
      const row = pfmea?.rows[Number(match![2]) - 1];
      expect(row, a.title).toBeDefined();
      expect(
        computeActionPriority(row!.severity, row!.occurrence, row!.detection),
        a.title,
      ).toBe(a.ap);
    }
  });

  it('date every done action and include open, overdue and done items', () => {
    for (const a of DEMO_ACTIONS.filter((x) => x.status === 'done'))
      expect(a.completedInDays).toBeDefined();
    expect(
      DEMO_ACTIONS.some((a) => a.status !== 'done' && a.dueInDays < 0),
    ).toBe(true);
    expect(new Set(DEMO_ACTIONS.map((a) => a.ap).filter(Boolean))).toEqual(
      new Set(['H', 'M', 'L']),
    );
  });
});

describe('demo 8D reports', () => {
  it('validate against the application schema', () => {
    for (const d of DEMO_EIGHT_DS)
      expect(() => EightDReportSchema.parse(d.report(BASE))).not.toThrow();
  });

  it('are closed only when D8 is complete', () => {
    for (const d of DEMO_EIGHT_DS) {
      const report = EightDReportSchema.parse(d.report(BASE));
      const checks = checkEightD(report);
      const complete = checks.every((c) => c.complete);
      expect(d.closedInDays !== undefined).toBe(complete);
    }
  });

  it('close only after every action that names them is done', () => {
    let checked = 0;
    for (const d of DEMO_EIGHT_DS) {
      if (d.closedInDays === undefined) continue;
      const linked = DEMO_ACTIONS.filter(
        (a) =>
          a.title.includes(d.reference) || a.sourceRef.startsWith(d.reference),
      );
      for (const a of linked) {
        checked += 1;
        expect(a.status, a.title).toBe('done');
        expect(a.completedInDays!, a.title).toBeLessThanOrEqual(d.closedInDays);
      }
    }
    expect(checked).toBeGreaterThan(0);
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
    for (const id of Object.keys(DEMO_REVIEW_DUE))
      expect(ids.has(id)).toBe(true);
  });
});

describe('demo PFMEAs', () => {
  const results = new Map(
    DEMO_PFMEAS.map((p) => [p.code, validatePfmeaRows(p.rows)]),
  );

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
      expect(
        result,
        `${a.sourceRef} cites a PFMEA that is not seeded`,
      ).toBeDefined();
      expect(
        result!.rows[Number(match![2]) - 1]?.actionPriority,
        a.sourceRef,
      ).toBe(a.ap);
    }
  });

  it('record every PFMEA action in step 6 of the row it cites, and validate with it', () => {
    const base = new Date('2026-12-22T00:00:00Z');
    const pfmeaActions = DEMO_ACTIONS.filter((a) => a.source === 'pfmea');
    expect(pfmeaActions.every((a) => a.step6 !== undefined)).toBe(true);
    const planned = DEMO_PFMEAS.flatMap((p) =>
      withPlannedActions(p, base),
    ).filter((r) => r.actionStatus);
    expect(planned).toHaveLength(pfmeaActions.length);
    const row4 = withPlannedActions(DEMO_PFMEAS[0]!, base)[3]!;
    expect(row4).toMatchObject({
      detectionAction:
        'Add a second bore-gauge check after tool change on OP 20',
      responsible: 'Tomas Reyes',
      targetDate: '2026-12-16',
      actionStatus: 'implementation_pending',
    });
    expect(row4.preventionAction).toBeUndefined();
    for (const p of DEMO_PFMEAS)
      expect(
        validatePfmeaRows(withPlannedActions(p, base)).invalid,
        p.code,
      ).toEqual([]);
  });

  it('show every Action Priority level across the workspace', () => {
    const levels = new Set(
      [...results.values()].flatMap((r) =>
        r.rows.map((row) => row.actionPriority),
      ),
    );
    expect(levels).toEqual(new Set(['H', 'M', 'L']));
  });
});

describe('demo audit trail', () => {
  it('never dates an entry after the seed time, even when seeded at night', () => {
    const night = new Date(2026, 11, 23, 4, 30);
    for (const entry of DEMO_AUDIT_TRAIL)
      expect(trailTime(night, entry).getTime()).toBeLessThanOrEqual(
        night.getTime(),
      );
    const today = trailTime(night, { daysAgo: 0, at: '08:12' });
    expect([today.getDate(), today.getHours()]).toEqual([22, 8]);
    expect(trailTime(night, { daysAgo: 0, at: '03:10' }).getDate()).toBe(23);
  });

  const ids = new Map(DEMO_USERS.map((u, i) => [u.email, `user-${i}`]));

  function fakeAdmin(error: { message: string } | null = null) {
    const inserted: Record<string, unknown>[][] = [];
    const admin = {
      from: (table: string) => ({
        insert: async (rows: Record<string, unknown>[]) => {
          expect(table).toBe('audit_trail');
          inserted.push(rows);
          return { error };
        },
      }),
    };
    return { admin: admin as never, inserted };
  }

  it('names only demo users, several of them, at valid local times', () => {
    const emails = new Set(DEMO_USERS.map((u) => u.email));
    for (const e of DEMO_AUDIT_TRAIL) {
      expect(emails.has(`${e.who}@${DEMO_EMAIL_DOMAIN}`)).toBe(true);
      expect(e.at).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
      expect(e.daysAgo).toBeGreaterThanOrEqual(0);
    }
    expect(
      new Set(DEMO_AUDIT_TRAIL.map((e) => e.who)).size,
    ).toBeGreaterThanOrEqual(5);
  });

  it('inserts one row per entry with its user, local time and detail', async () => {
    const { admin, inserted } = fakeAdmin();
    await seedAuditTrail(admin, ids, DEMO_EMAIL_DOMAIN, BASE, () => {});
    const rows = inserted[0]!;
    expect(rows).toHaveLength(DEMO_AUDIT_TRAIL.length);
    const first = DEMO_AUDIT_TRAIL[0]!;
    const when = new Date(rows[0]!.created_at as string);
    expect(rows[0]!.user_id).toBe(ids.get(`${first.who}@${DEMO_EMAIL_DOMAIN}`));
    expect(
      `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`,
    ).toBe(first.at);
    expect(rows[0]!.query).toBe(first.detail);
  });

  it('describes the seeded programme with its real title and audit count', async () => {
    const { admin, inserted } = fakeAdmin();
    await seedAuditTrail(admin, ids, DEMO_EMAIL_DOMAIN, BASE, () => {});
    const request = demoAuditRequest(BASE);
    const planned = inserted[0]!.find((r) => r.action === 'audit_program_plan');
    expect(planned?.query).toBe(
      `Planned IATF 16949 QMS audit programme ${request.startMonth} (${planAuditProgram(request).audits.length} audits)`,
    );
  });

  it('fails on an unknown user and on an insert error', async () => {
    await expect(
      seedAuditTrail(
        fakeAdmin().admin,
        new Map(),
        DEMO_EMAIL_DOMAIN,
        BASE,
        () => {},
      ),
    ).rejects.toThrow(/unknown demo user/);
    await expect(
      seedAuditTrail(
        fakeAdmin({ message: 'boom' }).admin,
        ids,
        DEMO_EMAIL_DOMAIN,
        BASE,
        () => {},
      ),
    ).rejects.toThrow(/boom/);
  });
});

describe('PFMEA citations', () => {
  it('parses "PFMEA <code> row <n>" and nothing else', () => {
    expect(pfmeaCitation('PFMEA HSG-100 row 4')).toEqual({
      code: 'HSG-100',
      row: 4,
    });
    expect(pfmeaCitation('8D-2026-017 D3')).toBeNull();
    expect(pfmeaCitation('PFMEA HSG-100 row')).toBeNull();
  });

  it('points every PFMEA action at an existing row of a seeded PFMEA', () => {
    for (const action of DEMO_ACTIONS.filter((a) => a.source === 'pfmea')) {
      const cited = pfmeaCitation(action.sourceRef);
      const pfmea = DEMO_PFMEAS.find((p) => p.code === cited?.code);
      expect(pfmea, action.sourceRef).toBeDefined();
      expect(cited!.row).toBeGreaterThanOrEqual(1);
      expect(cited!.row).toBeLessThanOrEqual(pfmea!.rows.length);
    }
  });

  it('names each person by a firstname.lastname address', () => {
    for (const user of DEMO_USERS) {
      const [first, last] = user.name.toLowerCase().split(' ');
      expect(user.email).toBe(`${first}.${last}@${DEMO_EMAIL_DOMAIN}`);
    }
  });
});

describe('demo audit trail timeline', () => {
  const details = DEMO_AUDIT_TRAIL.map((entry) => ({
    ...entry,
    text:
      typeof entry.detail === 'function' ? entry.detail(BASE) : entry.detail,
  }));

  it('never records an 8D before it was received, and saves a closed 8D on its closing day', () => {
    for (const report of DEMO_EIGHT_DS) {
      for (const entry of details.filter((e) =>
        e.text.includes(report.reference),
      )) {
        expect(entry.daysAgo, entry.text).toBeLessThanOrEqual(
          -report.receivedInDays,
        );
        if (entry.text.includes('(closed)'))
          expect(entry.daysAgo, entry.text).toBe(-report.closedInDays!);
      }
    }
  });

  it('never records a PFMEA before it was created, and generates it on its creation day', () => {
    for (const pfmea of DEMO_PFMEAS) {
      const named = details.filter((e) =>
        e.text.includes(`${pfmea.process} / ${pfmea.product}`),
      );
      for (const entry of named) {
        expect(entry.daysAgo, entry.text).toBeLessThanOrEqual(
          pfmea.createdDaysAgo,
        );
        if (entry.action === 'pfmea_generation')
          expect(entry.daysAgo, entry.text).toBe(pfmea.createdDaysAgo);
      }
    }
  });

  it('dates each PFMEA revision at its last "Saved PFMEA" entry', () => {
    for (const pfmea of DEMO_PFMEAS) {
      const saves = details
        .filter(
          (e) =>
            e.action === 'pfmea_edit' &&
            e.text.includes(`${pfmea.process} / ${pfmea.product}`),
        )
        .sort((a, b) => a.daysAgo - b.daysAgo);
      const last = saves[0];
      if (!last) {
        expect(pfmea.revised, pfmea.code).toBeUndefined();
        continue;
      }
      expect(pfmea.revised, pfmea.code).toEqual({
        daysAgo: last.daysAgo,
        at: last.at,
      });
    }
  });
});
