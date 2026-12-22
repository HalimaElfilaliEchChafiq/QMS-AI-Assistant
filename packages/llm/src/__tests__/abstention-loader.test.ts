import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_ABSTENTION_MODEL, InvalidAbstentionModelError, getAbstentionModel, resetAbstentionModelCache } from '../abstention-loader';

const dir = mkdtempSync(join(tmpdir(), 'abstention-'));

afterEach(() => resetAbstentionModelCache());

describe('getAbstentionModel', () => {
  it('returns the bundled model, fitted with provenance, by default', () => {
    expect(getAbstentionModel({})).toBe(DEFAULT_ABSTENTION_MODEL);
    expect(DEFAULT_ABSTENTION_MODEL.provenance.samples).toBeGreaterThan(50);
    expect(DEFAULT_ABSTENTION_MODEL.threshold).toBe(0.5);
  });

  it('loads a deployment model from ABSTENTION_MODEL_PATH', () => {
    const path = join(dir, 'custom.json');
    writeFileSync(path, JSON.stringify({ ...DEFAULT_ABSTENTION_MODEL, threshold: 0.7 }));
    expect(getAbstentionModel({ ABSTENTION_MODEL_PATH: path }).threshold).toBe(0.7);
  });

  it('fails loudly on a missing or invalid file instead of falling back', () => {
    expect(() => getAbstentionModel({ ABSTENTION_MODEL_PATH: join(dir, 'missing.json') })).toThrow(InvalidAbstentionModelError);
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, JSON.stringify({ ...DEFAULT_ABSTENTION_MODEL, weights: [] }));
    expect(() => getAbstentionModel({ ABSTENTION_MODEL_PATH: bad })).toThrow(/weights|feature/);
  });
});
