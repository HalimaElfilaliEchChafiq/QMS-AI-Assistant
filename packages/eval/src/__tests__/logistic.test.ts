import { describe, expect, it } from 'vitest';

import {
  brierScore,
  crossValidatedProbabilities,
  expectedCalibrationError,
  fitLogistic,
  predict,
  reliabilityBins,
  solve,
} from '../logistic';
import { mulberry32 } from '../metrics';

/** Samples from a known model: P(y = 1) = sigmoid(0.5 + 2 x0 - 1 x1). */
function synthetic(n: number, seed: number) {
  const rand = mulberry32(seed);
  const gauss = () =>
    Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const x: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i++) {
    const row = [gauss(), gauss()];
    x.push(row);
    y.push(rand() < 1 / (1 + Math.exp(-(0.5 + 2 * row[0]! - row[1]!))) ? 1 : 0);
  }
  return { x, y };
}

describe('solve', () => {
  it('solves a linear system that needs pivoting', () => {
    const x = solve(
      [
        [0, 2, 1],
        [1, 1, 0],
        [3, 0, 1],
      ],
      [5, 3, 4],
    );
    [1, 2, 1].forEach((v, i) => expect(x[i]).toBeCloseTo(v, 10));
  });

  it('rejects a singular system', () => {
    expect(() =>
      solve(
        [
          [1, 2],
          [2, 4],
        ],
        [1, 2],
      ),
    ).toThrow(/Singular/);
  });
});

describe('fitLogistic', () => {
  it('recovers the generating coefficients on a large sample', () => {
    const { x, y } = synthetic(20000, 1);
    const fit = fitLogistic(x, y, 1e-6);
    // Weights are in standardised units: multiply back by the feature std.
    expect(fit.weights[0]! / fit.std[0]!).toBeCloseTo(2, 1);
    expect(fit.weights[1]! / fit.std[1]!).toBeCloseTo(-1, 1);
    const intercept =
      fit.bias -
      fit.weights.reduce((s, w, j) => s + (w * fit.mean[j]!) / fit.std[j]!, 0);
    expect(intercept).toBeCloseTo(0.5, 1);
  });

  it('stays finite on perfectly separable data thanks to the L2 penalty', () => {
    const fit = fitLogistic([[0], [1], [2], [3]], [0, 0, 1, 1]);
    expect(Number.isFinite(fit.weights[0]!)).toBe(true);
    expect(predict(fit, [3])).toBeGreaterThan(0.5);
    expect(predict(fit, [0])).toBeLessThan(0.5);
  });

  it('handles a constant feature without dividing by zero', () => {
    const fit = fitLogistic(
      [
        [1, 0],
        [1, 1],
        [1, 2],
        [1, 3],
      ],
      [0, 0, 1, 1],
    );
    expect(fit.weights.every(Number.isFinite)).toBe(true);
  });

  it('rejects mismatched inputs', () => {
    expect(() => fitLogistic([], [])).toThrow();
    expect(() => fitLogistic([[1]], [1, 0])).toThrow();
  });
});

describe('crossValidatedProbabilities', () => {
  const { x, y } = synthetic(400, 2);

  it('is deterministic for a seed and gives every sample an out-of-fold probability', () => {
    const a = crossValidatedProbabilities(x, y, 5, 7);
    expect(crossValidatedProbabilities(x, y, 5, 7)).toEqual(a);
    expect(a.every((p) => p > 0 && p < 1)).toBe(true);
  });

  it('is well calibrated on data from a logistic model', () => {
    const p = crossValidatedProbabilities(x, y, 5, 7);
    expect(expectedCalibrationError(p, y)).toBeLessThan(0.1);
    expect(brierScore(p, y)).toBeLessThan(0.2);
  });
});

describe('calibration metrics', () => {
  it('score a perfect predictor as 0 and an inverted one as 1', () => {
    expect(brierScore([1, 0, 1], [1, 0, 1])).toBe(0);
    expect(brierScore([0, 1], [1, 0])).toBe(1);
    expect(expectedCalibrationError([1, 0], [1, 0])).toBe(0);
  });

  it('bins predictions, includes 1.0 in the last bin and omits empty bins', () => {
    const bins = reliabilityBins([0.05, 0.07, 1, 0.95], [0, 1, 1, 1]);
    expect(bins.map((b) => [b.low, b.count])).toEqual([
      [0, 2],
      [0.9, 2],
    ]);
    expect(bins[0]!.observedRate).toBe(0.5);
  });
});
