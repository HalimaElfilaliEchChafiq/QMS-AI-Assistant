/**
 * pnpm --filter @kit/eval eval:retrieval --label baseline [--chunker paragraph] [--subset ci] [--note "what changed"] [--reranker http://127.0.0.1:8090]
 *
 * Writes reports/eval/retrieval-<label>.json with provenance, then regenerates
 * reports/eval.md from every saved run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { loadCorpus } from '../corpus';
import { goldSetProblems, loadGoldSet } from '../gold';
import { CHUNKERS, type ChunkerName, runRetrievalEval } from '../retrieval';
import { writeMarkdownReport } from '../report';
import { runContext } from '../run-context';
import { REPO_ROOT, findConnection } from '../supabase';
import { HttpReranker } from '@kit/ingestion/rerank';

/** Every fourth scored question plus every unanswerable one: the CI subset. */
export const CI_SUBSET_STRIDE = 4;

// pnpm forwards a literal `--` separator; drop it so parseArgs sees the options.
const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));

const { values } = parseArgs({
  args: argv,
  options: {
    label: { type: 'string' },
    chunker: { type: 'string', default: 'paragraph' },
    subset: { type: 'string' },
    note: { type: 'string' },
    reranker: { type: 'string' },
  },
  allowPositionals: true,
});

const label = values.label;
if (!label || !/^[a-z0-9-]+$/.test(label)) throw new Error('--label is required (lowercase letters, digits and dashes).');
if (!(values.chunker! in CHUNKERS)) throw new Error(`Unknown chunker "${values.chunker}". Known: ${Object.keys(CHUNKERS).join(', ')}`);

const corpus = loadCorpus();
const gold = loadGoldSet();
const problems = goldSetProblems(gold, corpus);
if (problems.length) throw new Error(`The gold set does not match the corpus:\n${problems.join('\n')}`);

let questionIds: Set<string> | undefined;
if (values.subset === 'ci') {
  questionIds = new Set(gold.questions.filter((q, i) => q.kind === 'unanswerable' || i % CI_SUBSET_STRIDE === 0).map((q) => q.id));
} else if (values.subset) {
  throw new Error('--subset accepts only "ci".');
}

const context = runContext(`pnpm --filter @kit/eval eval:retrieval ${argv.join(' ')}`.trim());
const run = await runRetrievalEval(findConnection(), corpus, gold, {
  label,
  note: values.note,
  chunker: values.chunker as ChunkerName,
  ollamaUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
  questionIds,
  reranker: values.reranker ? new HttpReranker({ baseUrl: values.reranker }) : undefined,
  log: (m) => process.stdout.write(`${m}\n`),
});

const dir = join(REPO_ROOT, 'reports', 'eval');
mkdirSync(dir, { recursive: true });
const file = join(dir, `retrieval-${label}.json`);
writeFileSync(file, `${JSON.stringify({ context, subset: values.subset ?? 'full', run }, null, 2)}\n`);
process.stdout.write(`Saved ${file}\n`);
writeMarkdownReport();
