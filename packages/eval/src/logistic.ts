/**
 * Small, dependency-free logistic regression for abstention calibration:
 * standardised features, L2-regularised Newton-Raphson (IRLS), seeded k-fold
 * cross-validation, and calibration metrics (Brier score, expected
 * calibration error, reliability bins).
 */
import { mulberry32 } from './metrics';

export interface LogisticFit {
  mean: number[];
  std: number[];
  weights: number[];
  bias: number;
}

/** Default L2 penalty on the weights (not the bias), in standardised units. */
export const DEFAULT_L2 = 1;
const MAX_ITERATIONS = 100;
const TOLERANCE = 1e-10;
const MIN_STD = 1e-9;

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Solves A x = b by Gauss-Jordan elimination with partial pivoting. */
export function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++)
      if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-14) throw new Error('Singular system');
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c++) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

export function fitLogistic(
  x: number[][],
  y: number[],
  l2 = DEFAULT_L2,
): LogisticFit {
  if (x.length === 0 || x.length !== y.length)
    throw new Error('fitLogistic needs as many labels as samples');
  const d = x[0]!.length;
  const mean = Array.from(
    { length: d },
    (_, j) => x.reduce((s, r) => s + r[j]!, 0) / x.length,
  );
  const std = Array.from({ length: d }, (_, j) => {
    const v = x.reduce((s, r) => s + (r[j]! - mean[j]!) ** 2, 0) / x.length;
    return Math.max(Math.sqrt(v), MIN_STD);
  });
  // Design matrix with a leading 1 for the bias.
  const z = x.map((r) => [1, ...r.map((v, j) => (v - mean[j]!) / std[j]!)]);
  let beta = new Array<number>(d + 1).fill(0);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    const p = z.map((row) =>
      sigmoid(row.reduce((s, v, j) => s + v * beta[j]!, 0)),
    );
    const grad = beta.map(
      (b, j) =>
        z.reduce((s, row, i) => s + row[j]! * (p[i]! - y[i]!), 0) +
        (j > 0 ? l2 * b : 0),
    );
    const hess = beta.map((_, j) =>
      beta.map(
        (__, k) =>
          z.reduce(
            (s, row, i) => s + row[j]! * row[k]! * p[i]! * (1 - p[i]!),
            0,
          ) + (j === k && j > 0 ? l2 : 0),
      ),
    );
    const step = solve(hess, grad);
    beta = beta.map((b, j) => b - step[j]!);
    if (Math.max(...step.map(Math.abs)) < TOLERANCE) break;
  }
  return { mean, std, bias: beta[0]!, weights: beta.slice(1) };
}

export function predict(fit: LogisticFit, row: number[]): number {
  return sigmoid(
    fit.bias +
      row.reduce(
        (s, v, j) => s + fit.weights[j]! * ((v - fit.mean[j]!) / fit.std[j]!),
        0,
      ),
  );
}

/** Out-of-fold probabilities from stratified, seeded k-fold cross-validation. */
export function crossValidatedProbabilities(
  x: number[][],
  y: number[],
  folds: number,
  seed: number,
  l2 = DEFAULT_L2,
): number[] {
  const rand = mulberry32(seed);
  const fold = new Array<number>(y.length);
  for (const label of [0, 1]) {
    const idx = y
      .map((v, i) => [v, i] as const)
      .filter(([v]) => v === label)
      .map(([, i]) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [idx[i], idx[j]] = [idx[j]!, idx[i]!];
    }
    idx.forEach((sample, k) => (fold[sample] = k % folds));
  }
  const out = new Array<number>(y.length);
  for (let f = 0; f < folds; f++) {
    const train = y.map((_, i) => i).filter((i) => fold[i] !== f);
    const model = fitLogistic(
      train.map((i) => x[i]!),
      train.map((i) => y[i]!),
      l2,
    );
    for (let i = 0; i < y.length; i++)
      if (fold[i] === f) out[i] = predict(model, x[i]!);
  }
  return out;
}

export function brierScore(p: number[], y: number[]): number {
  return p.reduce((s, v, i) => s + (v - y[i]!) ** 2, 0) / p.length;
}

export interface ReliabilityBin {
  low: number;
  high: number;
  count: number;
  meanPredicted: number;
  observedRate: number;
}

/** Equal-width reliability bins over [0, 1]; empty bins are omitted. */
export function reliabilityBins(
  p: number[],
  y: number[],
  bins = 10,
): ReliabilityBin[] {
  const out: ReliabilityBin[] = [];
  for (let b = 0; b < bins; b++) {
    const low = b / bins;
    const high = (b + 1) / bins;
    const idx = p
      .map((v, i) => [v, i] as const)
      .filter(([v]) => v >= low && (v < high || (b === bins - 1 && v <= high)))
      .map(([, i]) => i);
    if (idx.length === 0) continue;
    out.push({
      low,
      high,
      count: idx.length,
      meanPredicted: idx.reduce((s, i) => s + p[i]!, 0) / idx.length,
      observedRate: idx.reduce((s, i) => s + y[i]!, 0) / idx.length,
    });
  }
  return out;
}

/** Expected calibration error: bin-size-weighted gap between predicted and observed rates. */
export function expectedCalibrationError(
  p: number[],
  y: number[],
  bins = 10,
): number {
  return reliabilityBins(p, y, bins).reduce(
    (s, b) =>
      s + (b.count / p.length) * Math.abs(b.meanPredicted - b.observedRate),
    0,
  );
}
