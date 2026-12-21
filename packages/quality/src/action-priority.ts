/**
 * Action Priority (AP) for Process FMEA, per the AIAG & VDA FMEA Handbook
 * (1st edition, 2019), "Action Priority (AP) for DFMEA and PFMEA" table.
 *
 * Source: AIAG & VDA FMEA Handbook 2019, "Action Priority (AP) for DFMEA
 * and PFMEA" table (same table for both). The cells below were transcribed
 * from the handbook layout; their verification against independent public
 * reproductions is tracked cell by cell in docs/AUDIT.md ->
 * "AP table verification". Do not change a cell without updating that log.
 *
 * The table is keyed by bands of Severity (S), Occurrence (O) and
 * Detection (D). This function is deterministic and pure: the LLM never
 * computes AP, it only proposes S/O/D ratings that are validated first.
 */

export type ActionPriority = 'H' | 'M' | 'L';

export const RATING_MIN = 1;
export const RATING_MAX = 10;

type SeverityBand = 'S9_10' | 'S7_8' | 'S4_6' | 'S2_3' | 'S1';
type OccurrenceBand = 'O8_10' | 'O6_7' | 'O4_5' | 'O2_3' | 'O1';
/** Detection columns, in table order: D 7-10, D 5-6, D 2-4, D 1. */
type DetectionRow = readonly [ActionPriority, ActionPriority, ActionPriority, ActionPriority];

const AP_TABLE: Readonly<Record<SeverityBand, Readonly<Record<OccurrenceBand, DetectionRow>>>> = {
  S9_10: {
    O8_10: ['H', 'H', 'H', 'H'],
    O6_7: ['H', 'H', 'H', 'H'],
    O4_5: ['H', 'H', 'H', 'M'],
    O2_3: ['H', 'M', 'L', 'L'],
    O1: ['L', 'L', 'L', 'L'],
  },
  S7_8: {
    O8_10: ['H', 'H', 'H', 'H'],
    O6_7: ['H', 'H', 'H', 'M'],
    O4_5: ['H', 'M', 'M', 'M'],
    O2_3: ['M', 'M', 'L', 'L'],
    O1: ['L', 'L', 'L', 'L'],
  },
  S4_6: {
    O8_10: ['H', 'H', 'M', 'M'],
    O6_7: ['M', 'M', 'M', 'L'],
    O4_5: ['M', 'L', 'L', 'L'],
    O2_3: ['L', 'L', 'L', 'L'],
    O1: ['L', 'L', 'L', 'L'],
  },
  S2_3: {
    O8_10: ['M', 'M', 'L', 'L'],
    O6_7: ['L', 'L', 'L', 'L'],
    O4_5: ['L', 'L', 'L', 'L'],
    O2_3: ['L', 'L', 'L', 'L'],
    O1: ['L', 'L', 'L', 'L'],
  },
  S1: {
    O8_10: ['L', 'L', 'L', 'L'],
    O6_7: ['L', 'L', 'L', 'L'],
    O4_5: ['L', 'L', 'L', 'L'],
    O2_3: ['L', 'L', 'L', 'L'],
    O1: ['L', 'L', 'L', 'L'],
  },
};

export class InvalidRatingError extends RangeError {
  constructor(name: string, value: unknown) {
    super(`${name} must be an integer from ${RATING_MIN} to ${RATING_MAX}, got ${String(value)}`);
    this.name = 'InvalidRatingError';
  }
}

export function isValidRating(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= RATING_MIN && value <= RATING_MAX;
}

function assertRating(name: string, value: number): void {
  if (!isValidRating(value)) {
    throw new InvalidRatingError(name, value);
  }
}

function severityBand(s: number): SeverityBand {
  if (s >= 9) return 'S9_10';
  if (s >= 7) return 'S7_8';
  if (s >= 4) return 'S4_6';
  if (s >= 2) return 'S2_3';
  return 'S1';
}

function occurrenceBand(o: number): OccurrenceBand {
  if (o >= 8) return 'O8_10';
  if (o >= 6) return 'O6_7';
  if (o >= 4) return 'O4_5';
  if (o >= 2) return 'O2_3';
  return 'O1';
}

function detectionColumn(d: number): 0 | 1 | 2 | 3 {
  if (d >= 7) return 0;
  if (d >= 5) return 1;
  if (d >= 2) return 2;
  return 3;
}

/**
 * Compute the AIAG-VDA Action Priority for one failure chain.
 * @throws InvalidRatingError when a rating is not an integer in 1..10.
 */
export function computeActionPriority(severity: number, occurrence: number, detection: number): ActionPriority {
  assertRating('Severity', severity);
  assertRating('Occurrence', occurrence);
  assertRating('Detection', detection);
  return AP_TABLE[severityBand(severity)][occurrenceBand(occurrence)][detectionColumn(detection)];
}

/** Legacy Risk Priority Number, kept only for display next to AP. */
export function computeRpn(severity: number, occurrence: number, detection: number): number {
  assertRating('Severity', severity);
  assertRating('Occurrence', occurrence);
  assertRating('Detection', detection);
  return severity * occurrence * detection;
}

const AP_ORDER: Readonly<Record<ActionPriority, number>> = { L: 0, M: 1, H: 2 };

export function compareActionPriority(a: ActionPriority, b: ActionPriority): number {
  return AP_ORDER[a] - AP_ORDER[b];
}
