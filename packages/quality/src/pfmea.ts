/**
 * PFMEA row schema (AIAG-VDA 7-step structure, steps 2-6 flattened into one
 * row per failure chain) with validation and deterministic repair.
 *
 * The LLM proposes rows as JSON. Rows are validated with Zod; Action
 * Priority is always recomputed here and any AP value supplied by the model
 * is discarded.
 */
import { z } from 'zod';

import {
  type ActionPriority,
  type ApTable,
  DEFAULT_AP_TABLE,
  RATING_MAX,
  RATING_MIN,
  computeActionPriority,
} from './action-priority';
import { isCalendarDate } from './dates';

const rating = z.number().int().min(RATING_MIN).max(RATING_MAX);
/** Longest text accepted in one PFMEA cell; keeps stored rows and exports bounded. */
export const PFMEA_MAX_TEXT = 1000;
const text = z.string().trim().min(1).max(PFMEA_MAX_TEXT);
const optionalText = z.string().trim().max(PFMEA_MAX_TEXT).optional();
export { isCalendarDate };
/** Dates as stored before calendar dates were checked: the format only. */
const storedIsoDate = z
  .union([
    z.literal(''),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  ])
  .optional();
const isoDate = z
  .union([
    z.literal(''),
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
      .refine(isCalendarDate, 'Not a calendar date'),
  ])
  .optional();

/** Step 6 action status, as on the AIAG-VDA form. */
export const PFMEA_ACTION_STATUSES = [
  'open',
  'decision_pending',
  'implementation_pending',
  'completed',
  'not_implemented',
] as const;
export type PfmeaActionStatus = (typeof PFMEA_ACTION_STATUSES)[number];
export const PFMEA_ACTION_STATUS_LABEL: Record<PfmeaActionStatus, string> = {
  open: 'Open',
  decision_pending: 'Decision pending',
  implementation_pending: 'Implementation pending',
  completed: 'Completed',
  not_implemented: 'Not implemented',
};

/** One failure chain, without the cross-field rules (extend this one). */
export const pfmeaDraftRowObject = z.object({
  // Stable row id, kept across saves so an action can cite the row even after
  // rows are added, deleted or reordered. Assigned by the server (withRowIds);
  // repairDraftRow drops one that is not a UUID (a model may number its rows).
  id: z.string().uuid().optional(),
  processStep: text,
  processFunction: text,
  failureMode: text,
  failureEffect: text,
  failureCause: text,
  preventionControl: z.string().trim().max(PFMEA_MAX_TEXT).default(''),
  detectionControl: z.string().trim().max(PFMEA_MAX_TEXT).default(''),
  severity: rating,
  occurrence: rating,
  detection: rating,
  // Step 6 (optimization) is completed by the team, never generated: every field is optional.
  preventionAction: optionalText,
  detectionAction: optionalText,
  responsible: z.string().trim().max(200).optional(),
  targetDate: isoDate,
  actionStatus: z
    .union([z.literal(''), z.enum(PFMEA_ACTION_STATUSES)])
    .optional(),
  // Results of the action (step 6, right half of the form): what was done and the re-rating.
  actionTaken: optionalText,
  completionDate: isoDate,
  revisedSeverity: rating.optional(),
  revisedOccurrence: rating.optional(),
  revisedDetection: rating.optional(),
});

export const COMPLETED_NEEDS_DATE =
  'A completed action needs its completion date';

/** What the model is asked to produce for one failure chain, with the cross-field rules. */
export const pfmeaDraftRowSchema = pfmeaDraftRowObject.superRefine(
  (row, ctx) => {
    if (row.actionStatus === 'completed' && !row.completionDate)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['completionDate'],
        message: COMPLETED_NEEDS_DATE,
      });
  },
);

export type PfmeaDraftRow = z.infer<typeof pfmeaDraftRowSchema>;

/**
 * Completion dates after `today` (the plant's date, YYYY-MM-DD): an action
 * cannot have been completed in the future.
 */
export function futureCompletionIssues(
  rows: ReadonlyArray<Pick<PfmeaDraftRow, 'completionDate'>>,
  today: string,
): RowIssue[] {
  return rows.flatMap((row, index) =>
    row.completionDate && row.completionDate > today
      ? [
          {
            index,
            path: 'completionDate',
            message: `Completion date ${row.completionDate} is after today`,
          },
        ]
      : [],
  );
}

export interface PfmeaRow extends PfmeaDraftRow {
  actionPriority: ActionPriority;
  /** AP after the action, computed once all three revised ratings are set. */
  revisedActionPriority?: ActionPriority;
}

export const pfmeaDraftSchema = z.object({
  rows: z.array(pfmeaDraftRowSchema).min(1),
});

export interface RowIssue {
  index: number;
  path: string;
  message: string;
}

export interface PfmeaValidationResult {
  rows: PfmeaRow[];
  invalid: Array<{ index: number; raw: unknown; issues: RowIssue[] }>;
  /** Rows that needed a deterministic repair before they validated. */
  repairedIndexes: number[];
  /** Share of rows valid without any repair, 0..1. */
  firstPassValidRate: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RATING_FIELDS = ['severity', 'occurrence', 'detection'] as const;
const TEXT_FIELDS = [
  'processStep',
  'processFunction',
  'failureMode',
  'failureEffect',
  'failureCause',
] as const;

/**
 * Deterministic, conservative repairs for common model mistakes:
 * numeric strings ("7") and floats with an integer value (7.0) for ratings,
 * snake_case keys. Values outside 1..10 are never clamped: they stay invalid
 * and are flagged so an engineer decides.
 */
export function repairDraftRow(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const source = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    out[key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  for (const field of RATING_FIELDS) {
    const value = out[field];
    if (typeof value === 'string' && /^\s*\d+(\.0+)?\s*$/.test(value))
      out[field] = Number(value);
  }
  for (const field of TEXT_FIELDS) {
    if (typeof out[field] === 'number') out[field] = String(out[field]);
  }
  if ('id' in out && !(typeof out.id === 'string' && UUID.test(out.id)))
    delete out.id;
  return out;
}

function toIssues(index: number, error: z.ZodError): RowIssue[] {
  return error.issues.map((issue) => ({
    index,
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

function finalize(row: PfmeaDraftRow, table: ApTable): PfmeaRow {
  const { revisedSeverity: s, revisedOccurrence: o, revisedDetection: d } = row;
  return {
    ...row,
    actionPriority: computeActionPriority(
      row.severity,
      row.occurrence,
      row.detection,
      table,
    ),
    ...(s !== undefined && o !== undefined && d !== undefined
      ? { revisedActionPriority: computeActionPriority(s, o, d, table) }
      : {}),
  };
}

/**
 * Rows already stored are read with the field rules only: a report saved
 * before a cross-field or calendar rule existed still shows its Action
 * Priorities and still exports. The full rules apply when rows are generated
 * or saved.
 */
const storedRowSchema = pfmeaDraftRowObject.extend({
  targetDate: storedIsoDate,
  completionDate: storedIsoDate,
});

export type PfmeaRowRules = 'save' | 'stored';

/** Validate model output rows, repairing what can be repaired safely. */
export function validatePfmeaRows(
  rawRows: readonly unknown[],
  table: ApTable = DEFAULT_AP_TABLE,
  rules: PfmeaRowRules = 'save',
): PfmeaValidationResult {
  const schema = rules === 'stored' ? storedRowSchema : pfmeaDraftRowSchema;
  const rows: PfmeaRow[] = [];
  const invalid: PfmeaValidationResult['invalid'] = [];
  const repairedIndexes: number[] = [];
  let firstPass = 0;

  rawRows.forEach((raw, index) => {
    const direct = schema.safeParse(raw);
    if (direct.success) {
      firstPass++;
      rows.push(finalize(direct.data, table));
      return;
    }
    const repaired = schema.safeParse(repairDraftRow(raw));
    if (repaired.success) {
      repairedIndexes.push(index);
      rows.push(finalize(repaired.data, table));
      return;
    }
    invalid.push({ index, raw, issues: toIssues(index, repaired.error) });
  });

  return {
    rows,
    invalid,
    repairedIndexes,
    firstPassValidRate: rawRows.length === 0 ? 0 : firstPass / rawRows.length,
  };
}

/**
 * Give every row a stable id: a row keeps the id it has, and a row without one
 * (new, generated, or a duplicate of an id already used) gets a fresh UUID.
 */
export function withRowIds<T extends { id?: string }>(
  rows: readonly T[],
  newId: () => string = () => crypto.randomUUID(),
): Array<T & { id: string }> {
  const seen = new Set<string>();
  return rows.map((row) => {
    const id = row.id !== undefined && !seen.has(row.id) ? row.id : newId();
    seen.add(id);
    return { ...row, id };
  });
}

/**
 * JSON schema handed to Ollama / OpenAI-compatible structured output.
 * It stays inside the subset accepted by OpenAI strict mode (every object
 * closed with additionalProperties: false, every property required, no
 * length keywords); Zod enforces the remaining rules after parsing.
 */
export const PFMEA_DRAFT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['rows'],
  properties: {
    rows: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          ...TEXT_FIELDS,
          'preventionControl',
          'detectionControl',
          ...RATING_FIELDS,
        ],
        properties: {
          ...Object.fromEntries(
            TEXT_FIELDS.map((f) => [f, { type: 'string' }]),
          ),
          preventionControl: { type: 'string' },
          detectionControl: { type: 'string' },
          ...Object.fromEntries(
            RATING_FIELDS.map((f) => [
              f,
              { type: 'integer', minimum: RATING_MIN, maximum: RATING_MAX },
            ]),
          ),
        },
      },
    },
  },
} as const;
