/**
 * The audit-programme form as people fill it in (names, comma-separated
 * clauses) and its mapping to the planner request of @kit/quality.
 *
 * Ids are derived from names. A process owner who is also an auditor gets
 * that auditor's id, so the planner's independence rule (nobody audits a
 * process they own or their own department) applies to them.
 */
import {
  type AuditProgramRequest,
  AuditProgramRequestSchema,
  type Risk,
} from '@kit/quality/audit-program';

export type StandardCode = 'ISO9001' | 'IATF16949';

export interface ProcessRow {
  name: string;
  department: string;
  owner: string;
  risk: Risk;
  /** Comma- or space-separated clause numbers, as typed. */
  clauses: string;
}

export interface AuditorRow {
  name: string;
  department: string;
  standards: StandardCode[];
  maxAuditsPerMonth: number;
}

export interface ProgramForm {
  title: string;
  standard: StandardCode;
  startMonth: string;
  months: number;
  processes: ProcessRow[];
  auditors: AuditorRow[];
  /** Audits per cycle by risk; kept from a saved request so a re-plan does not reset it. */
  auditsPerCycle?: Record<Risk, number>;
}

export function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function parseClauses(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[\s,;]+/)
        .map((c) => c.trim())
        .filter(Boolean),
    ),
  ];
}

/** Make ids unique by suffixing repeats: a, a-2, a-3. */
function uniqueIds(names: string[], prefix: string): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const base = `${prefix}${slug(name) || 'unnamed'}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

export function formToRequest(form: ProgramForm): AuditProgramRequest {
  const auditorIds = uniqueIds(
    form.auditors.map((a) => a.name),
    'a-',
  );
  const auditorByName = new Map(
    form.auditors.map((a, i) => [a.name.trim().toLowerCase(), auditorIds[i]!]),
  );
  const processIds = uniqueIds(
    form.processes.map((p) => p.name),
    'p-',
  );
  return {
    standard: form.standard,
    startMonth: form.startMonth,
    months: form.months,
    processes: form.processes.map((p, i) => ({
      id: processIds[i]!,
      name: p.name.trim(),
      department: p.department.trim(),
      ownerId:
        auditorByName.get(p.owner.trim().toLowerCase()) ??
        `o-${slug(p.owner) || processIds[i]!}`,
      risk: p.risk,
      clauses: parseClauses(p.clauses),
    })),
    auditors: form.auditors.map((a, i) => ({
      id: auditorIds[i]!,
      name: a.name.trim(),
      department: a.department.trim(),
      standards: a.standards,
      maxAuditsPerMonth: a.maxAuditsPerMonth,
    })),
    ...(form.auditsPerCycle ? { auditsPerCycle: form.auditsPerCycle } : {}),
  };
}

/** A form prefilled from a saved request; owners who are not auditors show their id as a name (o-daniel-reed: Daniel Reed). */
export function requestToForm(
  request: AuditProgramRequest,
  title: string,
): ProgramForm {
  const parsed = AuditProgramRequestSchema.parse(request);
  const auditorName = new Map(parsed.auditors.map((a) => [a.id, a.name]));
  return {
    title,
    standard: parsed.standard,
    startMonth: parsed.startMonth,
    months: parsed.months,
    processes: parsed.processes.map((p) => ({
      name: p.name,
      department: p.department,
      owner:
        auditorName.get(p.ownerId) ??
        p.ownerId
          .replace(/^o-/, '')
          .replace(/-/g, ' ')
          .replace(/\b[a-z]/g, (c) => c.toUpperCase()),
      risk: p.risk,
      clauses: p.clauses.join(', '),
    })),
    auditors: parsed.auditors.map((a) => ({
      name: a.name,
      department: a.department,
      standards: a.standards,
      maxAuditsPerMonth: a.maxAuditsPerMonth,
    })),
    auditsPerCycle: parsed.auditsPerCycle,
  };
}

/** First problem a person can fix in the form, or null when the planner will accept it. */
export function formProblem(form: ProgramForm): string | null {
  if (form.title.trim().length < 3)
    return 'Give the programme a title of at least 3 characters.';
  if (form.processes.length === 0) return 'Add at least one process.';
  if (form.auditors.length === 0) return 'Add at least one auditor.';
  for (const [i, p] of form.processes.entries()) {
    if (!p.name.trim() || !p.department.trim() || !p.owner.trim())
      return `Process ${i + 1}: fill the name, department and owner.`;
    if (parseClauses(p.clauses).length === 0)
      return `Process ${i + 1}: list at least one clause, for example 8.5.1.`;
  }
  for (const [i, a] of form.auditors.entries()) {
    if (!a.name.trim() || !a.department.trim())
      return `Auditor ${i + 1}: fill the name and department.`;
    if (a.standards.length === 0)
      return `Auditor ${i + 1}: select at least one standard the auditor is qualified for.`;
  }
  const parsed = AuditProgramRequestSchema.safeParse(formToRequest(form));
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return `${issue.path.join(' ') || 'Programme'}: ${issue.message}`;
  }
  return null;
}
