#!/usr/bin/env node
/**
 * pnpm models:setup
 *
 * Pulls the local models QualityPilot uses and derives the text-only chat
 * model. qualitypilot/gemma4-e4b-text is gemma4:e4b without its vision and
 * audio projector (946 MiB): the app only sends text to the local model, and
 * leaving the projector out keeps about 1 GB of the 8 GB laptop GPU free
 * (reports/vram/). The weights, the draft model for speculative decoding,
 * the chat renderer and parser and the sampling parameters are unchanged;
 * Ollama reuses the pulled blobs, so nothing is copied.
 *
 * Usage: node scripts/setup-ollama-models.mjs [--skip-pull]
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BASE_CHAT_MODEL = 'gemma4:e4b';
export const TEXT_CHAT_MODEL = 'qualitypilot/gemma4-e4b-text';
export const EMBEDDING_MODEL = 'bge-m3';

/**
 * Keeps the first FROM line (the language model) and drops later FROM lines
 * (the multimodal projector). Every other line is kept as is.
 */
export function textOnlyModelfile(modelfile) {
  let seenFrom = false;
  const kept = [];
  let dropped = 0;
  for (const line of modelfile.split(/\r?\n/)) {
    if (/^FROM\s/i.test(line)) {
      if (seenFrom) {
        dropped++;
        continue;
      }
      seenFrom = true;
    }
    kept.push(line);
  }
  if (!seenFrom) throw new Error('The Modelfile has no FROM line.');
  if (dropped === 0) throw new Error('The Modelfile has a single FROM line: there is no projector to remove.');
  return kept.join('\n');
}

function ollama(args, options = {}) {
  return execFileSync('ollama', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
}

function main() {
  const skipPull = process.argv.includes('--skip-pull');
  if (!skipPull) {
    for (const model of [BASE_CHAT_MODEL, EMBEDDING_MODEL]) {
      process.stdout.write(`Pulling ${model}...\n`);
      ollama(['pull', model], { stdio: 'inherit' });
    }
  }
  const modelfile = textOnlyModelfile(ollama(['show', '--modelfile', BASE_CHAT_MODEL]));
  const dir = mkdtempSync(join(tmpdir(), 'qualitypilot-'));
  try {
    const path = join(dir, 'Modelfile');
    writeFileSync(path, modelfile);
    ollama(['create', TEXT_CHAT_MODEL, '-f', path], { stdio: 'inherit' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`Ready: ${TEXT_CHAT_MODEL} (chat) and ${EMBEDDING_MODEL} (embeddings).\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
