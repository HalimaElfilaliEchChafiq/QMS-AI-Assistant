/**
 * Action Priority (AP) for DFMEA and PFMEA.
 *
 * Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public
 * sources. The lookup table is data, not code: the default table lives in
 * data/ap-table.aiag-vda-2019.json with its sources and per-cell votes
 * (docs/adr/0005-action-priority-table.md). A company that holds the
 * official handbook can load its own copy with AP_TABLE_PATH (see
 * ./ap-table-loader.ts) without changing code.
 *
 * The functions here are pure and deterministic. The LLM never computes AP:
 * it only proposes S/O/D ratings, which are validated first.
 */
import { z } from 'zod';

import defaultTableJson from '../data/ap-table.aiag-vda-2019.json';

export type ActionPriority = 'H' | 'M' | 'L';

export const RATING_MIN = 1;
export const RATING_MAX = 10;

export const AP_STATEMENT =
  'Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.';

const band = z
  .tuple([z.number().int(), z.number().int()])
  .refine(([lo, hi]) => lo <= hi, 'band lower bound exceeds upper bound');

/** Schema of an AP table file. Sources and notes are optional for company tables. */
export const apTableFileSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  statement: z.string().min(1),
  bands: z.object({
    severity: z.array(band).min(1),
    occurrence: z.array(band).min(1),
    detection: z.array(band).min(1),
  }),
  rows: z.record(z.string(), z.record(z.string(), z.string())),
  // Provenance only: how the published rows were derived from the sources.
  // Lookups always use `rows`; the tests check the rows against the votes.
  tieBreak: z.enum(['higher', 'lower']).optional(),
  sources: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        publisher: z.string(),
        url: z.string().url(),
        kind: z.string(),
        rows: z.record(z.string(), z.record(z.string(), z.string())),
      }),
    )
    .optional(),
});

export type ApTableFile = z.infer<typeof apTableFileSchema>;

/** A validated table ready for lookups. */
export interface ApTable {
  id: string;
  statement: string;
  /** cells[s-1][o-1][d-1] for every rating 1..10. */
  cells: ActionPriority[][][];
}

export class InvalidRatingError extends RangeError {
  constructor(name: string, value: unknown) {
    super(
      `${name} must be an integer from ${RATING_MIN} to ${RATING_MAX}, got ${String(value)}`,
    );
    this.name = 'InvalidRatingError';
  }
}

export class InvalidApTableError extends Error {
  constructor(message: string) {
    super(`Invalid Action Priority table: ${message}`);
    this.name = 'InvalidApTableError';
  }
}

export function isValidRating(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= RATING_MIN &&
    value <= RATING_MAX
  );
}

export function bandLabel([lo, hi]: readonly [number, number]): string {
  return lo === hi ? String(lo) : `${lo}-${hi}`;
}

/** Map every rating 1..10 to its band index; bands must cover 1..10 exactly once. */
function bandIndexByRating(
  name: string,
  bands: ReadonlyArray<readonly [number, number]>,
): number[] {
  const index: number[] = new Array(RATING_MAX + 1).fill(-1);
  bands.forEach(([lo, hi], i) => {
    if (lo < RATING_MIN || hi > RATING_MAX)
      throw new InvalidApTableError(
        `${name} band ${bandLabel([lo, hi])} is outside 1..10`,
      );
    for (let r = lo; r <= hi; r++) {
      if (index[r] !== -1)
        throw new InvalidApTableError(
          `${name} rating ${r} is in more than one band`,
        );
      index[r] = i;
    }
  });
  for (let r = RATING_MIN; r <= RATING_MAX; r++) {
    if (index[r] === -1)
      throw new InvalidApTableError(`${name} rating ${r} is not in any band`);
  }
  return index;
}

/** Validate a parsed table file and expand it to a 10x10x10 lookup. */
export function compileApTable(input: unknown): ApTable {
  const parsed = apTableFileSchema.safeParse(input);
  if (!parsed.success) {
    throw new InvalidApTableError(
      parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    );
  }
  const file = parsed.data;
  const sIdx = bandIndexByRating('severity', file.bands.severity);
  const oIdx = bandIndexByRating('occurrence', file.bands.occurrence);
  const dIdx = bandIndexByRating('detection', file.bands.detection);

  const cells: ActionPriority[][][] = [];
  for (let s = RATING_MIN; s <= RATING_MAX; s++) {
    const sLabel = bandLabel(file.bands.severity[sIdx[s]!]!);
    const sRow: ActionPriority[][] = [];
    for (let o = RATING_MIN; o <= RATING_MAX; o++) {
      const oLabel = bandLabel(file.bands.occurrence[oIdx[o]!]!);
      const letters = file.rows[sLabel]?.[oLabel];
      if (letters === undefined)
        throw new InvalidApTableError(
          `missing row severity ${sLabel}, occurrence ${oLabel}`,
        );
      if (
        !new RegExp(`^[HML]{${file.bands.detection.length}}$`).test(letters)
      ) {
        throw new InvalidApTableError(
          `row severity ${sLabel}, occurrence ${oLabel} must have ${file.bands.detection.length} letters H/M/L, got "${letters}"`,
        );
      }
      const oRow: ActionPriority[] = [];
      for (let d = RATING_MIN; d <= RATING_MAX; d++)
        oRow.push(letters[dIdx[d]!] as ActionPriority);
      sRow.push(oRow);
    }
    cells.push(sRow);
  }
  return { id: file.id, statement: file.statement, cells };
}

export const DEFAULT_AP_TABLE: ApTable = compileApTable(defaultTableJson);

function assertRating(name: string, value: number): void {
  if (!isValidRating(value)) throw new InvalidRatingError(name, value);
}

/**
 * Compute the Action Priority for one failure chain.
 * @throws InvalidRatingError when a rating is not an integer in 1..10.
 */
export function computeActionPriority(
  severity: number,
  occurrence: number,
  detection: number,
  table: ApTable = DEFAULT_AP_TABLE,
): ActionPriority {
  assertRating('Severity', severity);
  assertRating('Occurrence', occurrence);
  assertRating('Detection', detection);
  return table.cells[severity - 1]![occurrence - 1]![detection - 1]!;
}

/** Risk Priority Number (S x O x D, the method AP replaced), kept only for display next to AP. */
export function computeRpn(
  severity: number,
  occurrence: number,
  detection: number,
): number {
  assertRating('Severity', severity);
  assertRating('Occurrence', occurrence);
  assertRating('Detection', detection);
  return severity * occurrence * detection;
}

const AP_ORDER: Readonly<Record<ActionPriority, number>> = { L: 0, M: 1, H: 2 };

export function compareActionPriority(
  a: ActionPriority,
  b: ActionPriority,
): number {
  return AP_ORDER[a] - AP_ORDER[b];
}

/** Combinations where raising one rating lowers AP; empty for a well-formed table. */
export function findMonotonicityViolations(table: ApTable): string[] {
  const out: string[] = [];
  for (let s = 1; s <= RATING_MAX; s++)
    for (let o = 1; o <= RATING_MAX; o++)
      for (let d = 1; d <= RATING_MAX; d++) {
        const base = computeActionPriority(s, o, d, table);
        const next: Array<[string, number, number, number]> = [
          ['S', s + 1, o, d],
          ['O', s, o + 1, d],
          ['D', s, o, d + 1],
        ];
        for (const [axis, ns, no, nd] of next) {
          if (ns > RATING_MAX || no > RATING_MAX || nd > RATING_MAX) continue;
          if (
            compareActionPriority(
              computeActionPriority(ns, no, nd, table),
              base,
            ) < 0
          ) {
            out.push(`raising ${axis} from S${s} O${o} D${d} lowers AP`);
          }
        }
      }
  return out;
}
