import assert from 'node:assert/strict';
import { test } from 'node:test';

import { textOnlyModelfile } from '../setup-ollama-models.mjs';

const MODELFILE = ['# comment', 'FROM /blobs/main', 'DRAFT /blobs/draft', 'FROM /blobs/projector', 'RENDERER gemma4', 'PARSER gemma4', 'PARAMETER top_k 64'].join('\n');

test('keeps the language model, the draft model and every setting, and drops the projector', () => {
  const out = textOnlyModelfile(MODELFILE).split('\n');
  assert.deepEqual(out, ['# comment', 'FROM /blobs/main', 'DRAFT /blobs/draft', 'RENDERER gemma4', 'PARSER gemma4', 'PARAMETER top_k 64']);
});

test('refuses a Modelfile without a projector, so a changed base model is noticed', () => {
  assert.throws(() => textOnlyModelfile('FROM /blobs/main\nPARAMETER top_k 64'), /single FROM/);
});

test('refuses a Modelfile without FROM', () => {
  assert.throws(() => textOnlyModelfile('PARAMETER top_k 64'), /no FROM/);
});
