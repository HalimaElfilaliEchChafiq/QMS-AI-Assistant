import { describe, expect, it } from 'vitest';

import {
  HIGH_CONFIDENCE_PROBABILITY,
  confidenceFromDecision,
} from '../confidence';

describe('confidenceFromDecision', () => {
  it('is low whenever the system abstains', () => {
    expect(
      confidenceFromDecision({
        answer: false,
        probability: 0.49,
        method: 'calibrated',
      }),
    ).toBe('low');
    expect(
      confidenceFromDecision({
        answer: false,
        probability: null,
        method: 'similarity-rule',
      }),
    ).toBe('low');
  });

  it('is high only for calibrated answers at or above the threshold', () => {
    expect(
      confidenceFromDecision({
        answer: true,
        probability: HIGH_CONFIDENCE_PROBABILITY,
        method: 'calibrated',
      }),
    ).toBe('high');
    expect(
      confidenceFromDecision({
        answer: true,
        probability: 0.79,
        method: 'calibrated',
      }),
    ).toBe('medium');
  });

  it('never claims high confidence for the uncalibrated similarity rule', () => {
    expect(
      confidenceFromDecision({
        answer: true,
        probability: null,
        method: 'similarity-rule',
      }),
    ).toBe('medium');
  });
});
