/**
 * Pure helpers behind the PFMEA grid and its save route.
 *
 * The grid edits rows as strings (what the user typed); a row only gets an
 * Action Priority once its ratings are integers in 1..10. The AP shown while
 * editing comes from the same table the server uses, and the server
 * recomputes it on save, so the stored value is never one the browser sent.
 */
import {
  type ActionPriority,
  type ApTable,
  RATING_MAX,
  RATING_MIN,
  computeActionPriority,
} from '@kit/quality/action-priority';
import {
  COMPLETED_NEEDS_DATE,
  type PfmeaDraftRow,
  type PfmeaRow,
  isCalendarDate,
  repairDraftRow,
} from '@kit/quality/pfmea';

import { todayIso } from '~/components/quality/format';

export const PFMEA_TEXT_FIELDS = [
  'processStep',
  'processFunction',
  'failureMode',
  'failureEffect',
  'failureCause',
  'preventionControl',
  'detectionControl',
] as const;
export const PFMEA_RATING_FIELDS = [
  'severity',
  'occurrence',
  'detection',
] as const;
/** AIAG-VDA step 6, completed by the team; all optional. */
export const PFMEA_OPTIMIZATION_FIELDS = [
  'preventionAction',
  'detectionAction',
  'responsible',
  'targetDate',
  'actionStatus',
  'actionTaken',
  'completionDate',
] as const;
/** Re-rating after the action (step 6); optional, but each must be 1..10 when set. */
export const PFMEA_REVISED_RATING_FIELDS = [
  'revisedSeverity',
  'revisedOccurrence',
  'revisedDetection',
] as const;

export type PfmeaTextField = (typeof PFMEA_TEXT_FIELDS)[number];
export type PfmeaRatingField = (typeof PFMEA_RATING_FIELDS)[number];
export type PfmeaOptimizationField = (typeof PFMEA_OPTIMIZATION_FIELDS)[number];
export type PfmeaRevisedRatingField =
  (typeof PFMEA_REVISED_RATING_FIELDS)[number];
export type PfmeaField =
  | PfmeaTextField
  | PfmeaRatingField
  | PfmeaOptimizationField
  | PfmeaRevisedRatingField;

/** One grid row while it is being edited: ratings are kept as typed. */
/** `id` is the stored row id ('' for a row not saved yet); `key` is the React key. */
export type EditableRow = { key: string; id: string } & Record<
  PfmeaField,
  string
>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Fields that must not be blank (prevention and detection controls may be). */
const REQUIRED_TEXT: readonly PfmeaTextField[] = [
  'processStep',
  'processFunction',
  'failureMode',
  'failureEffect',
  'failureCause',
];

/** Parse a typed rating; null unless it is an integer in 1..10. */
export function parseRating(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= RATING_MIN && n <= RATING_MAX ? n : null;
}

/** Action Priority of an edited row, or null while a rating is missing or out of range. */
export function rowActionPriority(
  row: Pick<EditableRow, PfmeaRatingField>,
  table: ApTable,
): ActionPriority | null {
  const s = parseRating(row.severity);
  const o = parseRating(row.occurrence);
  const d = parseRating(row.detection);
  if (s === null || o === null || d === null) return null;
  return computeActionPriority(s, o, d, table);
}

/** Action Priority after the action, or null until all three revised ratings are valid. */
export function rowRevisedActionPriority(
  row: Pick<EditableRow, PfmeaRevisedRatingField>,
  table: ApTable,
): ActionPriority | null {
  const s = parseRating(row.revisedSeverity);
  const o = parseRating(row.revisedOccurrence);
  const d = parseRating(row.revisedDetection);
  if (s === null || o === null || d === null) return null;
  return computeActionPriority(s, o, d, table);
}

/**
 * A step-6 action still to be done whose target date is before `today`
 * (both YYYY-MM-DD, so they compare as strings).
 */
export function isActionOverdue(
  row: Pick<EditableRow, 'targetDate' | 'actionStatus'>,
  today: string,
): boolean {
  const target = row.targetDate.trim();
  return (
    ISO_DATE.test(target) &&
    target < today &&
    row.actionStatus !== 'completed' &&
    row.actionStatus !== 'not_implemented'
  );
}

/** Problems that block saving, one message per field. */
// Rows are immutable (an edit makes a new object), so the problems of a row can be cached per object:
// the grid asks for them several times per row per render.
const problemCache = new WeakMap<
  EditableRow,
  Partial<Record<PfmeaField, string>>
>();

export function rowProblems(
  row: EditableRow,
): Partial<Record<PfmeaField, string>> {
  const cached = problemCache.get(row);
  if (cached) return cached;
  const problems = computeRowProblems(row);
  problemCache.set(row, problems);
  return problems;
}

function computeRowProblems(
  row: EditableRow,
): Partial<Record<PfmeaField, string>> {
  const problems: Partial<Record<PfmeaField, string>> = {};
  for (const field of REQUIRED_TEXT) {
    if (row[field].trim() === '') problems[field] = 'Required';
  }
  for (const field of PFMEA_RATING_FIELDS) {
    if (parseRating(row[field]) === null)
      problems[field] = `Whole number ${RATING_MIN} to ${RATING_MAX}`;
  }
  for (const field of PFMEA_REVISED_RATING_FIELDS) {
    if (row[field].trim() !== '' && parseRating(row[field]) === null)
      problems[field] = `Whole number ${RATING_MIN} to ${RATING_MAX}`;
  }
  for (const field of ['targetDate', 'completionDate'] as const) {
    const value = row[field].trim();
    if (value !== '' && !ISO_DATE.test(value))
      problems[field] = 'Use YYYY-MM-DD';
    else if (value !== '' && !isCalendarDate(value))
      problems[field] = 'Not a calendar date';
  }
  const completion = row.completionDate.trim();
  if (!problems.completionDate) {
    if (row.actionStatus === 'completed' && completion === '')
      problems.completionDate = COMPLETED_NEEDS_DATE;
    else if (completion !== '' && completion > todayIso())
      problems.completionDate = 'After today';
  }
  return problems;
}

/**
 * Whether step 6 has been started for the row: any planned action, owner,
 * date, status or result. A row without one shows blank step-6 cells; on a
 * row with one, an empty cell is a gap and shows a dash.
 */
export function hasPlannedAction(row: EditableRow): boolean {
  return [
    row.preventionAction,
    row.detectionAction,
    row.responsible,
    row.targetDate,
    row.actionStatus,
    row.actionTaken,
    row.completionDate,
    row.revisedSeverity,
    row.revisedOccurrence,
    row.revisedDetection,
  ].some((value) => value.trim() !== '');
}

/** AIAG-VDA expects an action, or a documented decision, for every AP High chain. */
export function needsAction(
  row: EditableRow,
  ap: ActionPriority | null,
): boolean {
  return (
    ap === 'H' &&
    row.preventionAction.trim() === '' &&
    row.detectionAction.trim() === ''
  );
}

export function toEditable(row: PfmeaDraftRow, key: string): EditableRow {
  return {
    key,
    id: row.id ?? '',
    processStep: row.processStep,
    processFunction: row.processFunction,
    failureMode: row.failureMode,
    failureEffect: row.failureEffect,
    failureCause: row.failureCause,
    preventionControl: row.preventionControl,
    detectionControl: row.detectionControl,
    severity: String(row.severity),
    occurrence: String(row.occurrence),
    detection: String(row.detection),
    preventionAction: row.preventionAction ?? '',
    detectionAction: row.detectionAction ?? '',
    responsible: row.responsible ?? '',
    targetDate: row.targetDate ?? '',
    actionStatus: row.actionStatus ?? '',
    actionTaken: row.actionTaken ?? '',
    completionDate: row.completionDate ?? '',
    revisedSeverity: row.revisedSeverity?.toString() ?? '',
    revisedOccurrence: row.revisedOccurrence?.toString() ?? '',
    revisedDetection: row.revisedDetection?.toString() ?? '',
  };
}

/**
 * Best-effort editable row from a model row that failed validation, so an
 * engineer can correct it in the grid instead of losing it. Missing fields
 * stay blank; non-text values are shown as typed.
 */
export function fromRaw(raw: unknown, key: string): EditableRow {
  const repaired = repairDraftRow(raw);
  const source =
    repaired !== null &&
    typeof repaired === 'object' &&
    !Array.isArray(repaired)
      ? (repaired as Record<string, unknown>)
      : {};
  const row = emptyRow(key);
  if (typeof source.id === 'string') row.id = source.id;
  for (const field of [
    ...PFMEA_TEXT_FIELDS,
    ...PFMEA_RATING_FIELDS,
    ...PFMEA_OPTIMIZATION_FIELDS,
    ...PFMEA_REVISED_RATING_FIELDS,
  ]) {
    const value = source[field];
    if (typeof value === 'string' || typeof value === 'number')
      row[field] = String(value);
  }
  return row;
}

/**
 * The draft the save route receives; ratings that do not parse are sent as
 * typed and rejected there. Blank step 6 fields are left out, so a row nobody
 * planned an action for is stored exactly as before.
 */
export function toDraft(
  row: EditableRow,
): Record<keyof PfmeaDraftRow, string | number | undefined> {
  const rating = (v: string) => parseRating(v) ?? v;
  const optional = (v: string) => (v.trim() === '' ? undefined : v.trim());
  const optionalRating = (v: string) =>
    v.trim() === '' ? undefined : rating(v);
  return {
    id: optional(row.id),
    processStep: row.processStep.trim(),
    processFunction: row.processFunction.trim(),
    failureMode: row.failureMode.trim(),
    failureEffect: row.failureEffect.trim(),
    failureCause: row.failureCause.trim(),
    preventionControl: row.preventionControl.trim(),
    detectionControl: row.detectionControl.trim(),
    severity: rating(row.severity),
    occurrence: rating(row.occurrence),
    detection: rating(row.detection),
    preventionAction: optional(row.preventionAction),
    detectionAction: optional(row.detectionAction),
    responsible: optional(row.responsible),
    targetDate: optional(row.targetDate),
    actionStatus: optional(row.actionStatus),
    actionTaken: optional(row.actionTaken),
    completionDate: optional(row.completionDate),
    revisedSeverity: optionalRating(row.revisedSeverity),
    revisedOccurrence: optionalRating(row.revisedOccurrence),
    revisedDetection: optionalRating(row.revisedDetection),
  };
}

export function emptyRow(key: string, processStep = ''): EditableRow {
  return {
    key,
    id: '',
    processStep,
    processFunction: '',
    failureMode: '',
    failureEffect: '',
    failureCause: '',
    preventionControl: '',
    detectionControl: '',
    severity: '',
    occurrence: '',
    detection: '',
    preventionAction: '',
    detectionAction: '',
    responsible: '',
    targetDate: '',
    actionStatus: '',
    actionTaken: '',
    completionDate: '',
    revisedSeverity: '',
    revisedOccurrence: '',
    revisedDetection: '',
  };
}

/** Count rows per Action Priority; rows without a valid AP are counted as pending. */
export function apCounts(
  aps: ReadonlyArray<ActionPriority | null>,
): Record<ActionPriority, number> & { pending: number } {
  const counts = { H: 0, M: 0, L: 0, pending: 0 };
  for (const ap of aps) {
    if (ap === null) counts.pending++;
    else counts[ap]++;
  }
  return counts;
}

/** Deterministic Markdown summary of saved rows, kept for the Word and PDF exports. */
export function rowsToMarkdown(rows: readonly PfmeaRow[]): string {
  const header =
    '| Step | Failure mode | Effect | Cause | Prevention | Detection control | S | O | D | AP |';
  const divider = '|---|---|---|---|---|---|---|---|---|---|';
  const escape = (value: string) =>
    value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const body = rows.map(
    (r) =>
      `| ${[r.processStep, r.failureMode, r.failureEffect, r.failureCause, r.preventionControl, r.detectionControl].map(escape).join(' | ')} | ${r.severity} | ${r.occurrence} | ${r.detection} | ${r.actionPriority} |`,
  );
  return [header, divider, ...body].join('\n');
}
