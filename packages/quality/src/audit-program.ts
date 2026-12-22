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
  CATALOGUE,
  type Catalogue,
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

/** Audits per cycle by process risk, unless the request overrides it (three, two and one in a 12-month cycle). */
export const DEFAULT_AUDITS_PER_CYCLE: Record<Risk, number> = {
  high: 3,
  medium: 2,
  low: 1,
};
/** Request size limits: a plant programme is far below them, and they bound the planning work. */
export const MAX_PROCESSES = 200;
export const MAX_AUDITORS = 100;
export const MAX_CLAUSES_PER_PROCESS = 60;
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
  clauses: z.array(z.string().min(1)).min(1).max(MAX_CLAUSES_PER_PROCESS),
});
export type AuditProcess = z.infer<typeof AuditProcessSchema>;

export const AuditorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  department: z.string().min(1),
  standards: z.array(StandardSchema).min(1),
  maxAuditsPerMonth: z
    .number()
    .int()
    .min(1)
    .max(20)
    .default(DEFAULT_MAX_AUDITS_PER_MONTH),
});
export type Auditor = z.infer<typeof AuditorSchema>;

export const AuditProgramRequestSchema = z
  .object({
    standard: StandardSchema,
    startMonth: z.string().regex(MONTH_PATTERN, 'use YYYY-MM'),
    months: z
      .number()
      .int()
      .min(1)
      .max(MAX_CYCLE_MONTHS)
      .default(DEFAULT_CYCLE_MONTHS),
    processes: z.array(AuditProcessSchema).min(1).max(MAX_PROCESSES),
    auditors: z.array(AuditorSchema).min(1).max(MAX_AUDITORS),
    auditsPerCycle: z
      .object({
        high: z.number().int().min(1),
        medium: z.number().int().min(1),
        low: z.number().int().min(1),
      })
      .default(DEFAULT_AUDITS_PER_CYCLE),
  })
  .superRefine((request, ctx) => {
    for (const [name, list] of [
      ['process', request.processes],
      ['auditor', request.auditors],
    ] as const) {
      const ids = list.map((x) => x.id);
      const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
      if (duplicate)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${name} id ${duplicate} is used twice`,
        });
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

export type IssueCode =
  | 'unknown-clause'
  | 'out-of-scope-clause'
  | 'uncovered-clause'
  | 'no-independent-auditor'
  | 'no-available-auditor';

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
export function isQualified(
  auditor: Pick<Auditor, 'standards'>,
  standard: Standard,
): boolean {
  return (
    auditor.standards.includes(standard) ||
    (standard === 'ISO9001' && auditor.standards.includes('IATF16949'))
  );
}

/** Impartial: not the owner of the process and not from its department. */
export function isIndependent(
  auditor: Pick<Auditor, 'id' | 'department'>,
  process: Pick<AuditProcess, 'ownerId' | 'department'>,
): boolean {
  return (
    auditor.id !== process.ownerId &&
    auditor.department.trim().toLowerCase() !==
      process.department.trim().toLowerCase()
  );
}

function checklistFor(requirements: Requirement[]): ChecklistItem[] {
  return requirements.flatMap((r) =>
    r.evidenceQuestions.map((question) => ({
      clause: r.clause,
      title: r.title,
      standard: r.standard,
      question,
    })),
  );
}

/** Process clauses that exist in the catalogue and in the scope, plus issues for the rest. */
function scopedClauses(
  process: AuditProcess,
  standard: Standard,
  catalogue: Catalogue,
): { requirements: Requirement[]; issues: ProgramIssue[] } {
  const requirements: Requirement[] = [];
  const issues: ProgramIssue[] = [];
  for (const clause of [...new Set(process.clauses)]) {
    const requirement = findRequirement(clause, catalogue);
    if (!requirement) {
      issues.push({
        code: 'unknown-clause',
        processId: process.id,
        clause,
        message: `Clause ${clause} of process ${process.name} is not in the requirement catalogue.`,
      });
    } else if (!inScope(requirement, standard)) {
      issues.push({
        code: 'out-of-scope-clause',
        processId: process.id,
        clause,
        message: `Clause ${clause} (${requirement.standard}) is outside an ${standard} programme and was left out of ${process.name}.`,
      });
    } else {
      requirements.push(requirement);
    }
  }
  requirements.sort((a, b) => compareClauses(a.clause, b.clause));
  return { requirements, issues };
}

export function planAuditProgram(
  input: AuditProgramRequest,
  catalogue: Catalogue = CATALOGUE,
): AuditProgram {
  const request: ParsedRequest = AuditProgramRequestSchema.parse(input);
  const months = monthRange(request.startMonth, request.months);
  const issues: ProgramIssue[] = [];
  const monthLoad = months.map(() => 0);
  const auditorMonthLoad = new Map(
    request.auditors.map((a) => [a.id, months.map(() => 0)]),
  );
  const auditorTotal = new Map(request.auditors.map((a) => [a.id, 0]));
  const qualified = request.auditors
    .filter((a) => isQualified(a, request.standard))
    .sort((a, b) => a.id.localeCompare(b.id));

  const processes = [...request.processes].sort(
    (a, b) =>
      RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || a.id.localeCompare(b.id),
  );
  type Draft = Omit<PlannedAudit, 'id'> & { monthIndex: number };
  const audits: Draft[] = [];
  /** Issue of each unstaffed audit, linked to its own audit once ids are known. */
  const unstaffed = new Map<Draft, ProgramIssue>();

  for (const process of processes) {
    const { requirements, issues: clauseIssues } = scopedClauses(
      process,
      request.standard,
      catalogue,
    );
    issues.push(...clauseIssues);
    if (requirements.length === 0) continue;

    const independent = qualified.filter((a) => isIndependent(a, process));

    const count = Math.min(request.auditsPerCycle[process.risk], months.length);
    for (let k = 0; k < count; k++) {
      // Audit k of n falls in the k-th equal window of the cycle, which keeps repeat audits apart.
      const from = Math.floor((k * months.length) / count);
      const to = Math.floor(((k + 1) * months.length) / count);
      const window = Array.from({ length: to - from }, (_, i) => from + i).sort(
        (a, b) => monthLoad[a]! - monthLoad[b]! || a - b,
      );

      let placed: { monthIndex: number; auditor: Auditor } | undefined;
      for (const monthIndex of window) {
        const auditor = independent
          .filter(
            (a) =>
              auditorMonthLoad.get(a.id)![monthIndex]! < a.maxAuditsPerMonth,
          )
          .sort(
            (a, b) =>
              auditorTotal.get(a.id)! - auditorTotal.get(b.id)! ||
              a.id.localeCompare(b.id),
          )[0];
        if (auditor) {
          placed = { monthIndex, auditor };
          break;
        }
      }

      const monthIndex = placed?.monthIndex ?? window[0]!;
      if (placed) {
        auditorMonthLoad.get(placed.auditor.id)![monthIndex]! += 1;
        auditorTotal.set(
          placed.auditor.id,
          auditorTotal.get(placed.auditor.id)! + 1,
        );
      }
      monthLoad[monthIndex]! += 1;
      const audit = {
        processId: process.id,
        month: months[monthIndex]!,
        monthIndex,
        auditorId: placed?.auditor.id ?? null,
        clauses: requirements.map((r) => r.clause),
        checklist: checklistFor(requirements),
      };
      audits.push(audit);
      if (!placed) {
        const issue: ProgramIssue =
          independent.length === 0
            ? {
                code: 'no-independent-auditor',
                processId: process.id,
                message: `No qualified auditor outside ${process.department} can audit ${process.name}.`,
              }
            : {
                code: 'no-available-auditor',
                processId: process.id,
                message: `Every independent auditor of ${process.name} is fully booked between ${months[from]} and ${months[to - 1]}.`,
              };
        issues.push(issue);
        unstaffed.set(audit, issue);
      }
    }
  }

  audits.sort(
    (a, b) =>
      a.monthIndex - b.monthIndex || a.processId.localeCompare(b.processId),
  );
  const ordered = audits.map((draft, i) => {
    const { monthIndex: _monthIndex, ...audit } = draft;
    const id = `A${String(i + 1).padStart(2, '0')}`;
    const issue = unstaffed.get(draft);
    if (issue) issue.auditId = id;
    return { id, ...audit };
  });

  const coverage = coverageMatrix(
    request.standard,
    request.processes.map((p) => p.id),
    ordered,
    catalogue,
  );
  for (const clause of coverage.uncovered) {
    issues.push({
      code: 'uncovered-clause',
      clause,
      message: `No audit in the cycle covers clause ${clause} (${findRequirement(clause, catalogue)!.title}).`,
    });
  }
  return {
    standard: request.standard,
    months,
    coverage,
    audits: ordered,
    issues,
  };
}

/** Clause x process matrix built from the planned audits, not from the declarations. */
export function coverageMatrix(
  standard: Standard,
  processIds: string[],
  audits: Array<Pick<PlannedAudit, 'processId' | 'clauses'>>,
  catalogue: Catalogue = CATALOGUE,
): CoverageMatrix {
  const clauses = requirementsFor(standard, catalogue).map((r) => r.clause);
  const cells: Record<string, string[]> = Object.fromEntries(
    clauses.map((c) => [c, []]),
  );
  for (const audit of audits) {
    for (const clause of audit.clauses) {
      const cell = cells[clause];
      if (cell && !cell.includes(audit.processId)) cell.push(audit.processId);
    }
  }
  for (const cell of Object.values(cells)) cell.sort();
  return {
    clauses,
    processIds: [...processIds].sort(),
    cells,
    uncovered: clauses.filter((c) => cells[c]!.length === 0),
  };
}

/**
 * Re-checks a programme against the request, without the planner's helpers:
 * qualification, independence, scope and coverage are recomputed here with
 * their own code, so a bug in a shared helper cannot pass both sides.
 * Returns one message per violation.
 */
export function validateProgram(
  input: AuditProgramRequest,
  program: AuditProgram,
  catalogue: Catalogue = CATALOGUE,
): string[] {
  const request: ParsedRequest = AuditProgramRequestSchema.parse(input);
  const errors: string[] = [];
  // Months of the cycle, computed here rather than with the planner's monthRange.
  const [startYear, startMonth] = request.startMonth.split('-').map(Number) as [
    number,
    number,
  ];
  const months: string[] = [];
  for (let i = 0; i < request.months; i++) {
    const total = startYear * 12 + startMonth - 1 + i;
    months.push(
      `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`,
    );
  }
  const processes = new Map(request.processes.map((p) => [p.id, p]));
  const auditors = new Map(request.auditors.map((a) => [a.id, a]));
  const catalogueByClause = new Map(
    catalogue.clauses.map((r) => [r.clause, r]),
  );
  const scoped = (standard: Standard, clause: string) => {
    const r = catalogueByClause.get(clause);
    return (
      r !== undefined && (standard === 'IATF16949' || r.standard === 'ISO9001')
    );
  };
  const byNumber = (a: string, b: string) => {
    const x = a.split('.').map(Number);
    const y = b.split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
    return 0;
  };
  const load = new Map<string, number>();
  const qualifies = (auditor: ParsedRequest['auditors'][number]) =>
    auditor.standards.includes(request.standard) ||
    (request.standard === 'ISO9001' && auditor.standards.includes('IATF16949'));
  const independentOf = (
    auditor: ParsedRequest['auditors'][number],
    process: ParsedRequest['processes'][number],
  ) =>
    auditor.id !== process.ownerId &&
    auditor.department.trim().toLowerCase() !==
      process.department.trim().toLowerCase();
  const unstaffed: Array<{ auditId: string; processId: string }> = [];

  for (const audit of program.audits) {
    const process = processes.get(audit.processId);
    if (!process) {
      errors.push(`${audit.id}: unknown process ${audit.processId}`);
      continue;
    }
    if (!months.includes(audit.month))
      errors.push(`${audit.id}: month ${audit.month} is outside the cycle`);
    const expectedClauses = [...new Set(process.clauses)]
      .filter((c) => scoped(request.standard, c))
      .sort(byNumber);
    if (JSON.stringify(audit.clauses) !== JSON.stringify(expectedClauses))
      errors.push(
        `${audit.id}: clauses ${audit.clauses.join(', ')} are not the in-scope clauses of ${process.id} (${expectedClauses.join(', ')})`,
      );
    const expectedChecklist = audit.clauses.flatMap((c) =>
      (catalogueByClause.get(c)?.evidenceQuestions ?? []).map(
        (q) => `${c}|${q}`,
      ),
    );
    if (
      JSON.stringify(
        audit.checklist.map((i) => `${i.clause}|${i.question}`),
      ) !== JSON.stringify(expectedChecklist)
    )
      errors.push(
        `${audit.id}: checklist does not match the catalogue questions of its clauses`,
      );

    if (audit.auditorId === null) {
      unstaffed.push({ auditId: audit.id, processId: process.id });
      continue;
    }
    const auditor = auditors.get(audit.auditorId);
    if (!auditor) {
      errors.push(`${audit.id}: unknown auditor ${audit.auditorId}`);
      continue;
    }
    if (!qualifies(auditor))
      errors.push(
        `${audit.id}: ${auditor.id} is not qualified for ${request.standard}`,
      );
    if (!independentOf(auditor, process))
      errors.push(
        `${audit.id}: ${auditor.id} is not independent of ${process.id}`,
      );
    const key = `${auditor.id}/${audit.month}`;
    load.set(key, (load.get(key) ?? 0) + 1);
    if (load.get(key)! > auditor.maxAuditsPerMonth)
      errors.push(
        `${audit.id}: ${auditor.id} has more than ${auditor.maxAuditsPerMonth} audits in ${audit.month}`,
      );
  }

  const windowOf = new Map<string, string[]>();
  for (const process of request.processes) {
    const hasScopedClause = process.clauses.some((c) =>
      scoped(request.standard, c),
    );
    const expected = hasScopedClause
      ? Math.min(request.auditsPerCycle[process.risk], months.length)
      : 0;
    const own = program.audits
      .filter((a) => a.processId === process.id)
      .map((a) => months.indexOf(a.month))
      .sort((a, b) => a - b);
    if (own.length !== expected) {
      errors.push(
        `${process.id}: ${own.length} audits planned, expected ${expected}`,
      );
      continue;
    }
    // Repeat audits fall in successive equal windows of the cycle.
    const ownAudits = program.audits
      .filter((a) => a.processId === process.id)
      .sort((a, b) => months.indexOf(a.month) - months.indexOf(b.month));
    own.forEach((monthIndex, k) => {
      const from = Math.floor((k * months.length) / expected);
      const to = Math.floor(((k + 1) * months.length) / expected);
      windowOf.set(ownAudits[k]!.id, months.slice(from, to));
      if (monthIndex < from || monthIndex >= to)
        errors.push(
          `${process.id}: audit ${k + 1} of ${expected} is in ${months[monthIndex] ?? 'an unknown month'}, outside ${months[from]} to ${months[to - 1]}`,
        );
    });
  }

  // An unstaffed audit must be explained by the right issue, and the explanation must be true.
  for (const { auditId, processId } of unstaffed) {
    const process = processes.get(processId)!;
    const eligible = request.auditors.filter(
      (a) => qualifies(a) && independentOf(a, process),
    );
    const issueCodes = program.issues
      .filter((i) => i.auditId === auditId)
      .map((i) => i.code);
    if (eligible.length === 0) {
      if (!issueCodes.includes('no-independent-auditor'))
        errors.push(
          `${auditId}: has no auditor and no no-independent-auditor issue`,
        );
      continue;
    }
    if (!issueCodes.includes('no-available-auditor'))
      errors.push(
        `${auditId}: has no auditor although ${eligible.map((a) => a.id).join(', ')} qualify, and no no-available-auditor issue`,
      );
    const window = windowOf.get(auditId) ?? months;
    const free = eligible.filter((a) =>
      window.some((m) => (load.get(`${a.id}/${m}`) ?? 0) < a.maxAuditsPerMonth),
    );
    if (free.length > 0)
      errors.push(
        `${auditId}: left unstaffed although ${free.map((a) => a.id).join(', ')} had capacity in its window`,
      );
  }

  const covered = new Set(program.audits.flatMap((a) => a.clauses));
  const inScope = catalogue.clauses
    .filter((r) => scoped(request.standard, r.clause))
    .map((r) => r.clause);
  const uncovered = inScope.filter((c) => !covered.has(c));
  if (
    JSON.stringify([...program.coverage.uncovered].sort()) !==
    JSON.stringify([...uncovered].sort())
  )
    errors.push(
      'coverage matrix does not list the clauses that no audit covers',
    );
  for (const clause of inScope) {
    const cell = [
      ...new Set(
        program.audits
          .filter((a) => a.clauses.includes(clause))
          .map((a) => a.processId),
      ),
    ].sort();
    if (
      JSON.stringify(program.coverage.cells[clause] ?? []) !==
      JSON.stringify(cell)
    )
      errors.push(`coverage cell ${clause} does not match the planned audits`);
  }
  for (const clause of uncovered) {
    if (
      !program.issues.some(
        (i) => i.code === 'uncovered-clause' && i.clause === clause,
      )
    )
      errors.push(`uncovered clause ${clause} has no issue`);
  }
  return errors;
}
