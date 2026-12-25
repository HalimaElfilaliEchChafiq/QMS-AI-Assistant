import { describe, expect, it } from 'vitest';

import {
  type AbstentionModel,
  FEATURE_NAMES,
  abstentionModelSchema,
  answerProbability,
  decideAbstention,
  retrievalFeatures,
  similarityRuleGuard,
} from '../abstention';
import { DEFAULT_ABSTENTION_MODEL } from '../abstention-loader';

const model: AbstentionModel = {
  version: 1,
  featureNames: ['topRerank', 'topSimilarity'],
  mean: [0, 0.5],
  std: [2, 0.1],
  weights: [3, 1],
  bias: 0,
  threshold: 0.5,
  requiresReranker: true,
  provenance: {
    command: 'test',
    commit: 'abc',
    date: '2026-12-21',
    samples: 10,
    run: 'test',
  },
};

describe('retrievalFeatures', () => {
  it('computes features in FEATURE_NAMES order', () => {
    const f = retrievalFeatures([
      { similarity: 0.6, fulltextRank: 0, rerankScore: 4 },
      { similarity: 0.7, fulltextRank: Math.E - 1, rerankScore: 1 },
    ]);
    expect(FEATURE_NAMES).toEqual([
      'topRerank',
      'rerankMargin',
      'topSimilarity',
      'topBm25',
    ]);
    expect(f).toEqual([4, 3, 0.7, 1]);
  });

  it('is all zeros for no results and ignores missing reranker scores', () => {
    expect(retrievalFeatures([])).toEqual([0, 0, 0, 0]);
    expect(retrievalFeatures([{ similarity: 0.2, fulltextRank: 0 }])).toEqual([
      0, 0, 0.2, 0,
    ]);
  });
});

describe('answerProbability and decideAbstention', () => {
  const strong = [{ similarity: 0.6, fulltextRank: 3, rerankScore: 4 }];
  const weak = [{ similarity: 0.4, fulltextRank: 0, rerankScore: -4 }];

  it('applies standardisation and the logistic link', () => {
    // z = 3 * (4 - 0) / 2 + 1 * (0.6 - 0.5) / 0.1 = 7
    expect(answerProbability(model, strong)).toBeCloseTo(
      1 / (1 + Math.exp(-7)),
      12,
    );
  });

  it('answers on strong evidence and abstains on weak evidence', () => {
    expect(decideAbstention(model, strong, true)).toMatchObject({
      answer: true,
      method: 'calibrated',
    });
    expect(decideAbstention(model, weak, true)).toMatchObject({
      answer: false,
      method: 'calibrated',
    });
  });

  it('abstains when nothing was retrieved', () => {
    expect(decideAbstention(model, [], true).answer).toBe(false);
    expect(decideAbstention(null, [], false)).toEqual({
      answer: false,
      probability: null,
      method: 'similarity-rule',
    });
  });

  it('falls back to the similarity rule when the model needs a reranker that did not run, or there is no model', () => {
    expect(decideAbstention(model, weak, false)).toEqual({
      answer: true,
      probability: null,
      method: 'similarity-rule',
      fallback: 'no-reranker',
    });
    expect(
      decideAbstention(null, [{ similarity: 0.2, fulltextRank: 9 }], true),
    ).toMatchObject({ answer: false, fallback: 'no-model' });
  });

  it('applies only to searches embedded by the model it was fitted on', () => {
    const fitted = { ...model, embeddingModelId: 'ollama/bge-m3' };
    expect(decideAbstention(fitted, weak, true, 'ollama/bge-m3')).toMatchObject(
      { answer: false, method: 'calibrated' },
    );
    // Another embedder's similarity scale: the similarity rule decides (weak has similarity 0.4 >= 0.35).
    expect(
      decideAbstention(
        fitted,
        weak,
        true,
        'ollama/nomic-embed-text-v1.5-prefixed',
      ),
    ).toEqual({
      answer: true,
      probability: null,
      method: 'similarity-rule',
      fallback: 'other-embedder',
    });
    // Lexical-only search (no query embedding).
    expect(decideAbstention(fitted, weak, true, null)).toMatchObject({
      method: 'similarity-rule',
    });
    // Callers that cannot know the embedder, and models fitted before the field existed, keep the calibrated path.
    expect(decideAbstention(fitted, weak, true)).toMatchObject({
      method: 'calibrated',
    });
    expect(
      decideAbstention(
        model,
        weak,
        true,
        'ollama/nomic-embed-text-v1.5-prefixed',
      ),
    ).toMatchObject({ method: 'calibrated' });
  });

  it('ships a default model fitted on the default embedding model', () => {
    expect(DEFAULT_ABSTENTION_MODEL.embeddingModelId).toBe('ollama/bge-m3');
  });

  it('keeps the similarity rule threshold at 0.35', () => {
    expect(similarityRuleGuard([{ similarity: 0.35, fulltextRank: 0 }])).toBe(
      true,
    );
    expect(similarityRuleGuard([{ similarity: 0.349, fulltextRank: 0 }])).toBe(
      false,
    );
  });
});

describe('abstentionModelSchema', () => {
  it('rejects arrays that do not match the feature list', () => {
    expect(abstentionModelSchema.safeParse(model).success).toBe(true);
    expect(
      abstentionModelSchema.safeParse({ ...model, weights: [1] }).success,
    ).toBe(false);
    expect(
      abstentionModelSchema.safeParse({ ...model, std: [0, 1] }).success,
    ).toBe(false);
  });
});
