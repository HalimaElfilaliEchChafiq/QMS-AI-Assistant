import { describe, expect, it } from 'vitest';

import {
  AuditProgramRequestSchema,
  isIndependent,
  planAuditProgram,
} from '@kit/quality/audit-program';

import {
  type ProgramForm,
  formProblem,
  formToRequest,
  parseClauses,
  requestToForm,
  slug,
} from '../../lib/audit-forms';

const FORM: ProgramForm = {
  title: 'IATF 16949 internal audits 2027',
  standard: 'IATF16949',
  startMonth: '2027-01',
  months: 12,
  processes: [
    {
      name: 'Machining',
      department: 'Production',
      owner: 'Jonas Weber',
      risk: 'high',
      clauses: '8.5.1, 7.1.5; 8.5.1',
    },
    {
      name: 'Quality assurance',
      department: 'Quality',
      owner: 'Head of quality',
      risk: 'medium',
      clauses: '10.2 9.1.1',
    },
  ],
  auditors: [
    {
      name: 'Jonas Weber',
      department: 'Production',
      standards: ['ISO9001', 'IATF16949'],
      maxAuditsPerMonth: 1,
    },
    {
      name: 'Maya Okafor',
      department: 'Quality',
      standards: ['IATF16949'],
      maxAuditsPerMonth: 2,
    },
  ],
};

describe('parseClauses and slug', () => {
  it('splits on commas, semicolons and spaces and drops repeats', () => {
    expect(parseClauses(' 8.5.1, 7.1.5;8.5.1  9.1 ')).toEqual([
      '8.5.1',
      '7.1.5',
      '9.1',
    ]);
    expect(parseClauses('  ')).toEqual([]);
  });

  it('makes URL-safe ids', () => {
    expect(slug('  Quality Assurance / QA ')).toBe('quality-assurance-qa');
  });
});

describe('formToRequest', () => {
  const request = formToRequest(FORM);

  it('produces a request the planner schema accepts', () => {
    expect(AuditProgramRequestSchema.safeParse(request).success).toBe(true);
  });

  it('links an owner who is also an auditor to that auditor, so independence applies', () => {
    const machining = request.processes[0]!;
    const weber = request.auditors[0]!;
    expect(machining.ownerId).toBe(weber.id);
    expect(isIndependent(weber, machining)).toBe(false);
    const program = planAuditProgram(request);
    for (const audit of program.audits.filter(
      (a) => a.processId === machining.id,
    ))
      expect(audit.auditorId).not.toBe(weber.id);
  });

  it('gives owners who are not auditors their own id and keeps ids unique', () => {
    expect(request.processes[1]!.ownerId).toBe('o-head-of-quality');
    const twice = formToRequest({
      ...FORM,
      auditors: [FORM.auditors[1]!, FORM.auditors[1]!],
    });
    expect(twice.auditors.map((a) => a.id)).toEqual([
      'a-maya-okafor',
      'a-maya-okafor-2',
    ]);
  });
});

describe('requestToForm', () => {
  it('round-trips a form through the request', () => {
    const back = requestToForm(formToRequest(FORM), FORM.title);
    expect(back.processes.map((p) => p.owner)).toEqual([
      'Jonas Weber',
      'Head Of Quality',
    ]);
    expect(back.processes[0]!.clauses).toBe('8.5.1, 7.1.5');
    const { auditsPerCycle, ...rest } = formToRequest(back);
    expect(rest).toEqual(formToRequest({ ...FORM, processes: back.processes }));
    expect(auditsPerCycle).toEqual({ high: 3, medium: 2, low: 1 });
  });

  it('keeps a custom audits-per-cycle setting through a re-plan', () => {
    const custom = {
      ...formToRequest(FORM),
      auditsPerCycle: { high: 4, medium: 2, low: 1 },
    };
    expect(
      formToRequest(requestToForm(custom, 'Re-plan')).auditsPerCycle,
    ).toEqual({ high: 4, medium: 2, low: 1 });
  });
});

describe('formProblem', () => {
  it('accepts a complete form', () => {
    expect(formProblem(FORM)).toBeNull();
  });

  it.each([
    [{ ...FORM, title: 'x' }, /title/],
    [{ ...FORM, processes: [] }, /at least one process/],
    [
      { ...FORM, processes: [{ ...FORM.processes[0]!, clauses: ' , ' }] },
      /Process 1: list at least one clause/,
    ],
    [
      { ...FORM, auditors: [{ ...FORM.auditors[0]!, standards: [] }] },
      /Auditor 1: select at least one standard/,
    ],
    [{ ...FORM, startMonth: '2027-13' }, /startMonth/],
  ])('names the first problem to fix (%#)', (form, message) => {
    expect(formProblem(form as ProgramForm)).toMatch(message);
  });
});
