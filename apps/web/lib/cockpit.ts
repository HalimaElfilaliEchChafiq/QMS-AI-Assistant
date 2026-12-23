/**
 * Quality cockpit summaries: pure functions over the workspace records, so the
 * page only fetches and renders. Dates are ISO `YYYY-MM-DD` strings compared
 * as text, which orders them correctly.
 */
import type { AuditProgram } from '@kit/quality/audit-program';
import {
  type Discipline,
  type EightDReport,
  checkEightD,
} from '@kit/quality/eight-d';

export type ActionPriority = 'H' | 'M' | 'L';
export type ActionStatus = 'open' | 'in_progress' | 'done';

export interface ActionRecord {
  id: string;
  title: string;
  process: string;
  source: 'pfmea' | '8d' | 'audit';
  source_ref: string | null;
  action_priority: ActionPriority | null;
  owner_name: string;
  due_date: string;
  status: ActionStatus;
}

export const AP_ORDER: readonly ActionPriority[] = ['H', 'M', 'L'];

/** Days a review may be ahead to count as due soon. */
export const REVIEW_HORIZON_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Days a document is overdue for review on `today`, or null when it is not overdue or has no date. */
export function reviewDaysOverdue(
  reviewDue: string | null | undefined,
  today: string,
): number | null {
  if (!reviewDue) return null;
  const late = daysBetween(reviewDue, today);
  return late > 0 ? late : null;
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      MS_PER_DAY,
  );
}

export interface ActionSummary {
  open: number;
  overdue: number;
  /** Open actions per Action Priority (PFMEA actions only), split by overdue. */
  byPriority: Record<ActionPriority, { open: number; overdue: number }>;
  /** Open actions without an AP (8D and audit actions). */
  withoutPriority: { open: number; overdue: number };
  /** Open actions, AP High first, then by due date. */
  list: ActionRecord[];
}

const AP_RANK: Record<ActionPriority, number> = { H: 0, M: 1, L: 2 };

export interface OwnerLoad {
  owner: string;
  open: number;
  overdue: number;
  /** Days past due of the owner's oldest overdue action; 0 when none is overdue. */
  oldestOverdueDays: number;
}

/**
 * Open actions per owner, most overdue first: who the quality manager has to
 * chase. Done actions are ignored.
 */
export function actionsByOwner(
  actions: readonly ActionRecord[],
  today: string,
): OwnerLoad[] {
  const byOwner = new Map<string, OwnerLoad>();
  for (const a of actions) {
    if (a.status === 'done') continue;
    const load = byOwner.get(a.owner_name) ?? {
      owner: a.owner_name,
      open: 0,
      overdue: 0,
      oldestOverdueDays: 0,
    };
    load.open++;
    const late = daysBetween(a.due_date, today);
    if (late > 0) {
      load.overdue++;
      load.oldestOverdueDays = Math.max(load.oldestOverdueDays, late);
    }
    byOwner.set(a.owner_name, load);
  }
  return [...byOwner.values()].sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.oldestOverdueDays - a.oldestOverdueDays ||
      b.open - a.open ||
      a.owner.localeCompare(b.owner),
  );
}

export function summarizeActions(
  actions: ActionRecord[],
  today: string,
): ActionSummary {
  const open = actions.filter((a) => a.status !== 'done');
  const isOverdue = (a: ActionRecord) => a.due_date < today;
  const byPriority = Object.fromEntries(
    AP_ORDER.map((ap) => [ap, { open: 0, overdue: 0 }]),
  ) as ActionSummary['byPriority'];
  const withoutPriority = { open: 0, overdue: 0 };
  for (const a of open) {
    const bucket = a.action_priority
      ? byPriority[a.action_priority]
      : withoutPriority;
    bucket.open++;
    if (isOverdue(a)) bucket.overdue++;
  }
  // Overdue actions lead, so the cockpit's first rows never hide a missed date.
  const list = [...open].sort((a, b) => {
    const rank = (x: ActionRecord) =>
      x.action_priority ? AP_RANK[x.action_priority] : AP_ORDER.length;
    const late = Number(isOverdue(b)) - Number(isOverdue(a));
    if (late !== 0) return late;
    // Overdue actions: most overdue first, as in the owner panel.
    if (isOverdue(a))
      return (
        a.due_date.localeCompare(b.due_date) ||
        rank(a) - rank(b) ||
        a.title.localeCompare(b.title)
      );
    return (
      rank(a) - rank(b) ||
      a.due_date.localeCompare(b.due_date) ||
      a.title.localeCompare(b.title)
    );
  });
  return {
    open: open.length,
    overdue: open.filter(isOverdue).length,
    byPriority,
    withoutPriority,
    list,
  };
}

export interface CoverageCell {
  /** Audits of the programme that cover this clause in this process. */
  audits: number;
  /** Months of those audits, in order. */
  months: string[];
}

export interface CoverageHeatmap {
  clauses: string[];
  processes: Array<{ id: string; name: string }>;
  /** cells[clause][processId]; absent when the process does not include the clause. */
  cells: Record<string, Record<string, CoverageCell>>;
  /** Clauses in scope that no audit covers. */
  uncovered: string[];
  maxAudits: number;
}

const RISK_RANK = { high: 0, medium: 1, low: 2 } as const;

/**
 * Highest-risk processes first (IATF 16949 sets audit frequency by risk),
 * keeping the request order within a risk level. The calendar, the clause
 * coverage matrix and the cockpit heat-map all use this order.
 */
export function processesByRisk<T extends { risk: keyof typeof RISK_RANK }>(
  processes: readonly T[],
): T[] {
  return [...processes].sort((a, b) => RISK_RANK[a.risk] - RISK_RANK[b.risk]);
}

/**
 * Clause x process audit counts of a saved programme. Processes follow the
 * order of `processes` (callers pass the calendar order); ids without a name
 * come last. An array, not an object: object keys that look like integers
 * would be reordered numerically.
 */
export function coverageHeatmap(
  program: AuditProgram,
  processes: readonly { id: string; name: string }[],
): CoverageHeatmap {
  const nameOf = new Map(processes.map((p) => [p.id, p.name]));
  const cells: CoverageHeatmap['cells'] = {};
  for (const clause of program.coverage.clauses) cells[clause] = {};
  let maxAudits = 0;
  for (const audit of program.audits) {
    for (const clause of audit.clauses) {
      const row = (cells[clause] ??= {});
      const cell = (row[audit.processId] ??= { audits: 0, months: [] });
      cell.audits++;
      cell.months.push(audit.month);
      cell.months.sort();
      maxAudits = Math.max(maxAudits, cell.audits);
    }
  }
  return {
    clauses: program.coverage.clauses,
    processes: [
      ...processes
        .map((p) => p.id)
        .filter((id) => program.coverage.processIds.includes(id)),
      ...program.coverage.processIds.filter((id) => !nameOf.has(id)),
    ].map((id) => ({ id, name: nameOf.get(id) ?? id })),
    cells,
    uncovered: program.coverage.uncovered,
    maxAudits,
  };
}

/** A heat map rolled up to clause chapters, with how many clauses each chapter holds and leaves uncovered. */
export interface ChapterHeatmap {
  map: CoverageHeatmap;
  clauseCount: Record<string, number>;
  uncoveredCount: Record<string, number>;
}

/** "8" for "8.5.1.1": the top-level clause of the standard. */
export function clauseChapter(clause: string): string {
  return clause.split('.')[0]!;
}

/**
 * The clause x process map rolled up to chapter x process for a compact view.
 * One audit of a process may cover several clauses of a chapter, so a chapter
 * cell counts distinct audit months, not the sum of its clause cells.
 */
export function heatmapByChapter(map: CoverageHeatmap): ChapterHeatmap {
  const chapters: string[] = [];
  const clauseCount: Record<string, number> = {};
  const uncoveredCount: Record<string, number> = {};
  const months: Record<string, Record<string, Set<string>>> = {};
  const uncovered = new Set(map.uncovered);
  for (const clause of map.clauses) {
    const chapter = clauseChapter(clause);
    if (!(chapter in clauseCount)) {
      chapters.push(chapter);
      clauseCount[chapter] = 0;
      uncoveredCount[chapter] = 0;
      months[chapter] = {};
    }
    clauseCount[chapter]! += 1;
    if (uncovered.has(clause)) uncoveredCount[chapter]! += 1;
    for (const [processId, cell] of Object.entries(map.cells[clause] ?? {})) {
      const set = (months[chapter]![processId] ??= new Set());
      for (const m of cell.months) set.add(m);
    }
  }
  const cells: CoverageHeatmap['cells'] = {};
  let maxAudits = 0;
  for (const chapter of chapters) {
    cells[chapter] = {};
    for (const [processId, set] of Object.entries(months[chapter]!)) {
      const sorted = [...set].sort();
      cells[chapter][processId] = { audits: sorted.length, months: sorted };
      maxAudits = Math.max(maxAudits, sorted.length);
    }
  }
  return {
    map: {
      clauses: chapters,
      processes: map.processes,
      cells,
      uncovered: chapters.filter((c) => uncoveredCount[c]! > 0),
      maxAudits,
    },
    clauseCount,
    uncoveredCount,
  };
}

export interface ReviewRecord {
  id: string;
  title: string;
  review_due: string;
  owner: string | null;
}

export interface ReviewDue extends ReviewRecord {
  /** Negative when overdue. */
  daysLeft: number;
}

/** Documents overdue for review or due within the horizon, most urgent first. */
export function reviewsDue(
  docs: ReviewRecord[],
  today: string,
  horizonDays = REVIEW_HORIZON_DAYS,
): ReviewDue[] {
  return docs
    .map((d) => ({ ...d, daysLeft: daysBetween(today, d.review_due) }))
    .filter((d) => d.daysLeft <= horizonDays)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title));
}

export interface ComplaintRecord {
  id: string;
  reference: string;
  title: string;
  customer: string;
  received_on: string;
  closed_on: string | null;
  report: EightDReport;
}

export interface ComplaintStatus {
  id: string;
  reference: string;
  title: string;
  customer: string;
  receivedOn: string;
  ageDays: number;
  closed: boolean;
  /** First incomplete discipline, or null when every discipline is complete. */
  currentStep: Discipline | null;
  completedSteps: number;
}

export function complaintStatus(
  record: ComplaintRecord,
  today: string,
): ComplaintStatus {
  const checks = checkEightD(record.report);
  const current = checks.find((c) => !c.complete);
  return {
    id: record.id,
    reference: record.reference,
    title: record.title,
    customer: record.customer,
    receivedOn: record.received_on,
    ageDays: daysBetween(record.received_on, record.closed_on ?? today),
    closed: record.closed_on !== null,
    currentStep: current?.discipline ?? null,
    completedSteps: checks.filter((c) => c.complete).length,
  };
}

/** Cockpit order of complaints: open ones first, then the most recently received. */
export function compareComplaints(
  a: Pick<ComplaintStatus, 'closed' | 'receivedOn'>,
  b: Pick<ComplaintStatus, 'closed' | 'receivedOn'>,
): number {
  return (
    Number(a.closed) - Number(b.closed) ||
    b.receivedOn.localeCompare(a.receivedOn)
  );
}
