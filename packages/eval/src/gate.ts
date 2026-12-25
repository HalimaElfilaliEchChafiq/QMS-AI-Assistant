import type { Mode, RetrievalRun } from './retrieval';

/**
 * Regression floor for the CI evaluation subset. A run passes when no mode
 * leaks a restricted chunk to the low-clearance user and the gated mode stays
 * above the quality floors. The floors sit below the measured subset values
 * (reports/eval.md) to absorb Ollama nondeterminism, not to hide regressions.
 */
export interface EvalGate {
  mode: Mode;
  minRecallAt5: number;
  minMrrAt10: number;
}

/**
 * Measured on the CI subset of the 173-question gold set (run `ci-subset`, 38 scored questions, commit f4f0fe4,
 * 2026-12-22): hybrid recall@5 0.947, MRR@10 0.838. One more question falling out of the top 5
 * costs 0.026, so the floors allow one such miss or a few one-rank slips, but not a broad regression.
 */
export const CI_GATE: EvalGate = {
  mode: 'hybrid',
  minRecallAt5: 0.92,
  minMrrAt10: 0.8,
};

/** Returns one message per violated rule; an empty list means the gate passes. */
export function gateFailures(run: RetrievalRun, gate: EvalGate): string[] {
  const failures: string[] = [];
  for (const [mode, result] of Object.entries(run.modes)) {
    if (result && result.leakage.leakedQueries > 0) {
      failures.push(
        `${mode}: ${result.leakage.leakedQueries} of ${result.leakage.queries} queries returned chunks above the asker's clearance`,
      );
    }
  }
  const gated = run.modes[gate.mode];
  if (!gated) {
    failures.push(`${gate.mode}: mode was not measured`);
    return failures;
  }
  const recall = gated.summary.recall['@5']?.mean ?? Number.NaN;
  const mrr = gated.summary.mrr.mean;
  if (!(recall >= gate.minRecallAt5))
    failures.push(
      `${gate.mode}: recall@5 ${recall.toFixed(3)} below ${gate.minRecallAt5}`,
    );
  if (!(mrr >= gate.minMrrAt10))
    failures.push(
      `${gate.mode}: MRR@10 ${mrr.toFixed(3)} below ${gate.minMrrAt10}`,
    );
  return failures;
}
