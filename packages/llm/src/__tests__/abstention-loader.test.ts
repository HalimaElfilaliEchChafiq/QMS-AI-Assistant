import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  BUNDLED_ABSTENTION_MODELS,
  DEFAULT_ABSTENTION_MODEL,
  InvalidAbstentionModelError,
  getAbstentionModel,
  resetAbstentionModelCache,
} from '../abstention-loader';

const dir = mkdtempSync(join(tmpdir(), 'abstention-'));

afterEach(() => resetAbstentionModelCache());

describe('getAbstentionModel', () => {
  it('returns the bundled model, fitted with provenance, by default', () => {
    expect(getAbstentionModel({})).toBe(DEFAULT_ABSTENTION_MODEL);
    expect(DEFAULT_ABSTENTION_MODEL.provenance.samples).toBeGreaterThan(50);
    expect(DEFAULT_ABSTENTION_MODEL.threshold).toBe(0.5);
  });

  it('picks the bundled model fitted on the embedder of the search', () => {
    const ids = BUNDLED_ABSTENTION_MODELS.map((m) => m.embeddingModelId);
    expect(ids).toEqual([
      'ollama/bge-m3',
      'ollama/nomic-embed-text-v1.5-prefixed',
    ]);
    expect(
      getAbstentionModel({}, 'ollama/nomic-embed-text-v1.5-prefixed')
        .embeddingModelId,
    ).toBe('ollama/nomic-embed-text-v1.5-prefixed');
    expect(getAbstentionModel({}, 'ollama/bge-m3')).toBe(
      DEFAULT_ABSTENTION_MODEL,
    );
    // An embedder without a fit (or a lexical-only search) gets the default; decideAbstention then falls back.
    expect(getAbstentionModel({}, 'openai/text-embedding-3-small')).toBe(
      DEFAULT_ABSTENTION_MODEL,
    );
    expect(getAbstentionModel({}, null)).toBe(DEFAULT_ABSTENTION_MODEL);
  });

  it('every bundled model differs in its similarity scale, so the binding matters', () => {
    const [bge, nomic] = BUNDLED_ABSTENTION_MODELS;
    const at = (m: typeof bge) => m!.featureNames.indexOf('topSimilarity');
    expect(bge!.mean[at(bge)]).not.toBeCloseTo(nomic!.mean[at(nomic)]!, 2);
  });

  it('loads a deployment model from ABSTENTION_MODEL_PATH', () => {
    const path = join(dir, 'custom.json');
    writeFileSync(
      path,
      JSON.stringify({ ...DEFAULT_ABSTENTION_MODEL, threshold: 0.7 }),
    );
    expect(getAbstentionModel({ ABSTENTION_MODEL_PATH: path }).threshold).toBe(
      0.7,
    );
  });

  it('fails loudly on a missing or invalid file instead of falling back', () => {
    expect(() =>
      getAbstentionModel({ ABSTENTION_MODEL_PATH: join(dir, 'missing.json') }),
    ).toThrow(InvalidAbstentionModelError);
    const bad = join(dir, 'bad.json');
    writeFileSync(
      bad,
      JSON.stringify({ ...DEFAULT_ABSTENTION_MODEL, weights: [] }),
    );
    expect(() => getAbstentionModel({ ABSTENTION_MODEL_PATH: bad })).toThrow(
      /weights|feature/,
    );
  });
});
