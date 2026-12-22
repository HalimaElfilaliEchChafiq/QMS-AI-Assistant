/**
 * pnpm --filter @kit/eval eval:verifier --label qwen3.5-9b --model qwen3.5:9b [--think off]
 * Runs the document verifier over gold/verifier-cases.json and writes
 * reports/eval/verifier-<label>.json and reports/verifier.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { OllamaProvider } from '@kit/llm/providers';

import { loadCorpus } from '../corpus';
import { runContext } from '../run-context';
import { REPO_ROOT } from '../supabase';
import { loadVerifierCases, runVerifierEval } from '../verifier-eval';
import { writeVerifierReport } from '../verifier-report';

const LLM_TIMEOUT_MS = 120_000;

const { values } = parseArgs({
  options: {
    label: { type: 'string' },
    model: { type: 'string' },
    think: { type: 'string' },
  },
});
if (!values.label || !values.model)
  throw new Error('Pass --label and --model.');
if (
  values.think !== undefined &&
  values.think !== 'on' &&
  values.think !== 'off'
)
  throw new Error('--think accepts on or off.');

const corpus = loadCorpus();
const cases = loadVerifierCases(undefined, corpus);
const llm = new OllamaProvider({
  model: values.model,
  baseUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
  timeoutMs: LLM_TIMEOUT_MS,
  think: values.think === undefined ? undefined : values.think === 'on',
});
const context = runContext(
  `pnpm --filter @kit/eval eval:verifier ${process.argv.slice(2).join(' ')}`,
);
// Load the model before timing, so the first case does not carry the load time.
await llm.chat([{ role: 'user', content: 'Reply OK.' }], { maxTokens: 4 });
const result = await runVerifierEval(llm, cases, corpus, (line) =>
  process.stdout.write(`${line}\n`),
);

const dir = join(REPO_ROOT, 'reports', 'eval');
mkdirSync(dir, { recursive: true });
const file = join(dir, `verifier-${values.label}.json`);
writeFileSync(
  file,
  `${JSON.stringify({ context, label: values.label, model: values.model, think: values.think ?? 'model default', ...result }, null, 2)}\n`,
);
process.stdout.write(`Saved ${file}\nWrote ${writeVerifierReport()}\n`);
