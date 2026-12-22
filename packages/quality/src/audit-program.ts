/**
 * Deterministic internal-audit programme: coverage matrix, risk-based
 * frequency, independent auditor assignment, calendar and checklists.
 *
 * Nothing here calls a model: the same input always gives the same
 * programme, and `validateProgram` re-checks every rule independently of
 * the planner so a planner bug cannot pass silently.
 */
import { z } from 'zod';

import {
  type Catalogue,
  CATALOGUE,
  type Requirement,
  type Standard,
  StandardSchema,
  compareClauses,
  findRequirement,
  inScope,
  requirementsFor,
} from './requirements';

export const RiskSchema = z.enum(['high', 'medium', 'low']);
export type Risk = z.infer<typeof RiskSchema>;

/** Audits per cycle by process risk, unless the request overrides it. */
export const DEFAULT_AUDITS_PER_CYCLE: Record<Risk, number> = { high: 2, medium: 1, low: 1 };
export const DEFAULT_CYCLE_MONTHS = 12;
export const MAX_CYCLE_MONTHS = 36;
export const DEFAULT_MAX_AUDITS_PER_MONTH = 2;

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const RISK_ORDER: Record<Risk, number> = { high: 0, medium: 1, low: 2 };

export const AuditProcessSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  department: z.string().min(1),
  /** Person id of the process owner; an owner never audits their own process. */
  ownerId: z.string().min(1),
  risk: RiskSchema,
  clauses: z.array(z.string().min(1)).min(1),
});
export type AuditProcess = z.infer<typeof AuditProcessSchema>;

export const AuditorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  department: z.string().min(1),
  standards: z.array(StandardSchema).min(1),
  maxAuditsPerMonth: z.number().int().min(1).max(20).default(DEFAULT_MAX_AUDITS_PER_MONTH),
});
export type Auditor = z.infer<typeof AuditorSchema>;

export const AuditProgramRequestSchema = z
  .object({
    standard: StandardSchema,
    startMonth: z.string().regex(MONTH_PATTERN, 'use YYYY-MM'),
    months: z.number().int().min(1).max(MAX_CYCLE_MONTHS).default(DEFAULT_CYCLE_MONTHS),
    processes: z.array(AuditProcessSchema).min(1),
    auditors: z.array(AuditorSchema).min(1),
    auditsPerCycle: z
      .object({ high: z.number().int().min(1), medium: z.number().int().min(1), low: z.number().int().min(1) })
      .default(DEFAULT_AUDITS_PER_CYCLE),
  })
  .superRefine((request, ctx) => {
    for (const [name, list] of [
      ['process', request.processes],
      ['auditor', request.auditors],
    ] as const) {
      const ids = list.map((x) => x.id);
      const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
      if (duplicate) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${name} id ${duplicate} is used twice` });
    }
  });
export type AuditProgramRequest = z.input<typeof AuditProgramRequestSchema>;
type ParsedRequest = z.output<typeof AuditProgramRequestSchema>;

export interface ChecklistItem {
  clause: string;
  title: string;
  standard: Standard;
  question: string;
}

export interface PlannedAudit {
  id: string;
  processId: string;
  month: string;
  auditorId: string | null;
  clauses: string[];
  checklist: ChecklistItem[];
}

export interface CoverageMatrix {
  /** Clauses in scope, in clause order. */
  clauses: string[];
  processIds: string[];
  /** Clause -> processes whose audits cover it. */
  cells: Record<string, string[]>;
  uncovered: string[];
}

export type IssueCode = 'unknown-clause' | 'out-of-scope-clause' | 'uncovered-clause' | 'no-independent-auditor' | 'no-available-auditor';

export interface ProgramIssue {
  code: IssueCode;
  message: string;
  processId?: string;
  clause?: string;
  auditId?: string;
}

export interface AuditProgram {
  standard: Standard;
  months: string[];
  coverage: CoverageMatrix;
  audits: PlannedAudit[];
  issues: ProgramIssue[];
}

/** The `count` months starting at `start` (YYYY-MM). */
export function monthRange(start: string, count: number): string[] {
  const [year, month] = start.split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const index = year * 12 + (month - 1) + i;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  });
}

/** Qualified for the programme's standard; IATF auditors also cover ISO 9001. */
export function isQualified(auditor: Pick<Auditor, 'standards'>, standard: Standard): boolean {
  return auditor.standards.includes(standard) || (standard === 'ISO9001' && auditor.standards.includes('IATF16949'));
}

/** Impartial: not the owner of the process and not from its department. */
export function isIndependent(auditor: Pick<Auditor, 'id' | 'department'>, process: Pick<AuditProcess, 'ownerId' | 'department'>): boolean {
  return auditor.id !== process.ownerId && auditor.department.trim().toLowerCase() !== process.department.trim().toLowerCase();
}

function checklistFor(requirements: Requirement[]): ChecklistItem[] {
  return requirements.flatMap((r) => r.evidenceQuestions.map((question) => ({ clause: r.clause, title: r.title, standard: r.standard, question })));
}

/** Process clauses that exist in the catalogue and in the scope, plus issues for the rest. */
function scopedClauses(process: AuditProcess, standard: Standard, catalogue: Catalogue): { requirements: Requirement[]; issues: ProgramIssue[] } {
  const requirements: Requirement[] = [];
  const issues: ProgramIssue[] = [];
  for (const clause of [...new Set(process.clauses)]) {
    const requirement = findRequirement(clause, catalogue);
    if (!requirement) {
      issues.push({ code: 'unknown-clause', processId: process.id, clause, message: `Clause ${clause} of process ${process.name} is not in the requirement catalogue.` });
    } else if (!inScope(requirement, standard)) {
      issues.push({ code: 'out-of-scope-clause', processId: process.id, clause, message: `Clause ${clause} (${requirement.standard}) is outside an ${standard} programme and was left out of ${process.name}.` });
    } else {
      requirements.push(requirement);
    }
  }
  requirements.sort((a, b) => compareClauses(a.clause, b.clause));
  return { requirements, issues };
}

export function planAuditProgram(input: AuditProgramRequest, catalogue: Catalogue = CATALOGUE): AuditProgram {
  const request: ParsedRequest = AuditProgramRequestSchema.parse(input);
  const months = monthRange(request.startMonth, request.months);
  const issues: ProgramIssue[] = [];
  const monthLoad = months.map(() => 0);
  const auditorMonthLoad = new Map(request.auditors.map((a) => [a.id, months.map(() => 0)]));
  const auditorTotal = new Map(request.auditors.map((a) => [a.id, 0]));
  const qualified = request.auditors.filter((a) => isQualified(a, request.standard)).sort((a, b) => a.id.localeCompare(b.id));

  const processes = [...request.processes].sort((a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || a.id.localeCompare(b.id));
  const audits: Array<Omit<PlannedAudit, 'id'> & { monthIndex: number }> = [];

  for (const process of processes) {
    const { requirements, issues: clauseIssues } = scopedClauses(process, request.standard, catalogue);
    issues.push(...clauseIssues);
    if (requirements.length === 0) continue;

    const independent = qualified.filter((a) => isIndependent(a, process));
    if (independent.length === 0) {
      issues.push({ code: 'no-independent-auditor', processId: process.id, message: `No qualified auditor outside ${process.department} can audit ${process.name}.` });
    }

    const count = Math.min(request.auditsPerCycle[process.risk], months.length);
    for (let k = 0; k < count; k++) {
      // Audit k of n falls in the k-th equal window of the cycle, which keeps repeat audits apart.
      const from = Math.floor((k * months.length) / count);
      const to = Math.floor(((k + 1) * months.length) / count);
      const window = Array.from({ length: to - from }, (_, i) => from + i).sort((a, b) => monthLoad[a]! - monthLoad[b]! || a - b);

      let placed: { monthIndex: number; auditor: Auditor } | undefined;
      for (const monthIndex of window) {
        const auditor = independent
          .filter((a) => auditorMonthLoad.get(a.id)![monthIndex]! < a.maxAuditsPerMonth)
          .sort((a, b) => auditorTotal.get(a.id)! - auditorTotal.get(b.id)! || a.id.localeCompare(b.id))[0];
        if (auditor) {
          placed = { monthIndex, auditor };
          break;
        }
      }

      const monthIndex = placed?.monthIndex ?? window[0]!;
      if (placed) {
        auditorMonthLoad.get(placed.auditor.id)![monthIndex]! += 1;
        auditorTotal.set(placed.auditor.id, auditorTotal.get(placed.auditor.id)! + 1);
      } else if (independent.length > 0) {
        issues.push({ code: 'no-available-auditor', processId: process.id, message: `Every independent auditor of ${process.name} is fully booked between ${months[from]} and ${months[to - 1]}.` });
      }
      monthLoad[monthIndex]! += 1;
      audits.push({
        processId: process.id,
        month: months[monthIndex]!,
        monthIndex,
        auditorId: placed?.auditor.id ?? null,
        clauses: requirements.map((r) => r.clause),
        checklist: checklistFor(requirements),
      });
    }
  }

  const ordered = audits
    .sort((a, b) => a.monthIndex - b.monthIndex || a.processId.localeCompare(b.processId))
    .map(({ monthIndex: _monthIndex, ...audit }, i) => ({ id: `A${String(i + 1).padStart(2, '0')}`, ...audit }));

  for (const issue of issues) {
    if (issue.code === 'no-available-auditor' || issue.code === 'no-independent-auditor') {
      issue.auditId = ordered.find((a) => a.processId === issue.processId && a.auditorId === null)?.id;
    }
  }

  const coverage = coverageMatrix(request.standard, request.processes.map((p) => p.id), ordered, catalogue);
  for (const clause of coverage.uncovered) {
    issues.push({ code: 'uncovered-clause', clause, message: `No audit in the cycle covers clause ${clause} (${findRequirement(clause, catalogue)!.title}).` });
  }
  return { standard: request.standard, months, coverage, audits: ordered, issues };
}

/** Clause x process matrix built from the planned audits, not from the declarations. */
export function coverageMatrix(standard: Standard, processIds: string[], audits: Array<Pick<PlannedAudit, 'processId' | 'clauses'>>, catalogue: Catalogue = CATALOGUE): CoverageMatrix {
  const clauses = requirementsFor(standard, catalogue).map((r) => r.clause);
  const cells: Record<string, string[]> = Object.fromEntries(clauses.map((c) => [c, []]));
  for (const audit of audits) {
    for (const clause of audit.clauses) {
      const cell = cells[clause];
      if (cell && !cell.includes(audit.processId)) cell.push(audit.processId);
    }
  }
  for (const cell of Object.values(cells)) cell.sort();
  return { clauses, processIds: [...processIds].sort(), cells, uncovered: clauses.filter((c) => cells[c]!.length === 0) };
}

/**
 * Re-checks a programme against the request: frequency per process, months
 * inside the cycle, auditor qualification, independence and monthly load,
 * clause scope, and the coverage matrix. Returns one message per violation.
 */
export function validateProgram(input: AuditProgramRequest, program: AuditProgram, catalogue: Catalogue = CATALOGUE): string[] {
  const request: ParsedRequest = AuditProgramRequestSchema.parse(input);
  const errors: string[] = [];
  const months = monthRange(request.startMonth, request.months);
  const processes = new Map(request.processes.map((p) => [p.id, p]));
  const auditors = new Map(request.auditors.map((a) => [a.id, a]));
  const load = new Map<string, number>();

  for (const audit of program.audits) {
    const process = processes.get(audit.processId);
    if (!process) {
      errors.push(`${audit.id}: unknown process ${audit.processId}`);
      continue;
    }
    if (!months.includes(audit.month)) errors.push(`${audit.id}: month ${audit.month} is outside the cycle`);
    for (const clause of audit.clauses) {
      const requirement = findRequirement(clause, catalogue);
      if (!requirement || !inScope(requirement, request.standard) || !process.clauses.includes(clause)) errors.push(`${audit.id}: clause ${clause} is not an in-scope clause of ${process.id}`);
    }
    const expectedQuestions = audit.clauses.reduce((n, c) => n + (findRequirement(c, catalogue)?.evidenceQuestions.length ?? 0), 0);
    if (audit.checklist.length !== expectedQuestions) errors.push(`${audit.id}: checklist has ${audit.checklist.length} questions, expected ${expectedQuestions}`);
    if (audit.auditorId === null) continue;
    const auditor = auditors.get(audit.auditorId);
    if (!auditor) {
      errors.push(`${audit.id}: unknown auditor ${audit.auditorId}`);
      continue;
    }
    if (!isQualified(auditor, request.standard)) errors.push(`${audit.id}: ${auditor.id} is not qualified for ${request.standard}`);
    if (!isIndependent(auditor, process)) errors.push(`${audit.id}: ${auditor.id} is not independent of ${process.id}`);
    const key = `${auditor.id}/${audit.month}`;
    load.set(key, (load.get(key) ?? 0) + 1);
    if (load.get(key)! > auditor.maxAuditsPerMonth) errors.push(`${audit.id}: ${auditor.id} has more than ${auditor.maxAuditsPerMonth} audits in ${audit.month}`);
  }

  for (const process of request.processes) {
    const hasScopedClause = process.clauses.some((c) => {
      const r = findRequirement(c, catalogue);
      return r !== undefined && inScope(r, request.standard);
    });
    const expected = hasScopedClause ? Math.min(request.auditsPerCycle[process.risk], months.length) : 0;
    const actual = program.audits.filter((a) => a.processId === process.id).length;
    if (actual !== expected) errors.push(`${process.id}: ${actual} audits planned, expected ${expected}`);
  }

  const expectedCoverage = coverageMatrix(request.standard, request.processes.map((p) => p.id), program.audits, catalogue);
  if (JSON.stringify(expectedCoverage) !== JSON.stringify(program.coverage)) errors.push('coverage matrix does not match the planned audits');
  return errors;
}
