/**
 * Confidence level shown with an answer, derived from the abstention decision
 * (abstention.ts). It replaces the original hand-weighted score (0.5
 * similarity + 0.3 coverage + 0.2 freshness, fixed thresholds), which was not
 * calibrated and, on the gold set, never abstained (reports/abstention.md).
 */
import { type AbstentionDecision } from './abstention';

export type ConfidenceLevel = 'low' | 'medium' | 'high';

/** Calibrated probability from which an answer is labelled high confidence. */
export const HIGH_CONFIDENCE_PROBABILITY = 0.8;

/**
 * - abstained: low;
 * - answered with a calibrated probability >= 0.8: high;
 * - otherwise (including the similarity rule, which carries no probability): medium.
 */
export function confidenceFromDecision(
  decision: AbstentionDecision,
): ConfidenceLevel {
  if (!decision.answer) return 'low';
  if (
    decision.probability !== null &&
    decision.probability >= HIGH_CONFIDENCE_PROBABILITY
  )
    return 'high';
  return 'medium';
}
