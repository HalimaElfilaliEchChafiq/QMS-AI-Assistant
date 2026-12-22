/**
 * pnpm --filter @kit/eval eval:retrieval --label baseline [--chunker paragraph] [--subset ci] [--note "what changed"] [--reranker http://127.0.0.1:8090] [--gate] [--embedding-model ollama/nomic-embed-text]
 *
 * --gate exits with status 1 when the run leaks a restricted chunk or falls below CI_GATE.
 *
 * Writes reports/eval/retrieval-<label>.json with provenance, then regenerates
 * reports/eval.md from every saved run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { HttpReranker } from '@kit/ingestion/rerank';

import { loadCorpus } from '../corpus';
import { withActiveEmbeddingModel } from '../fixture';
import { CI_GATE, gateFailures } from '../gate';
import { goldSetProblems, loadGoldSet } from '../gold';
import { writeMarkdownReport } from '../report';
import { CHUNKERS, type ChunkerName, runRetrievalEval } from '../retrieval';
import { runContext } from '../run-context';
import { subsetIds } from '../subset';
import { REPO_ROOT, findEvalConnection } from '../supabase';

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
    gate: { type: 'boolean', default: false },
    'embedding-model': { type: 'string' },
  },
  allowPositionals: true,
});

const label = values.label;
if (!label || !/^[a-z0-9.-]+$/.test(label))
  throw new Error(
    '--label is required (lowercase letters, digits, dots and dashes).',
  );
if (!(values.chunker! in CHUNKERS))
  throw new Error(
    `Unknown chunker "${values.chunker}". Known: ${Object.keys(CHUNKERS).join(', ')}`,
  );

const corpus = loadCorpus();
const gold = loadGoldSet();
const problems = goldSetProblems(gold, corpus);
if (problems.length)
  throw new Error(
    `The gold set does not match the corpus:\n${problems.join('\n')}`,
  );

const questionIds = subsetIds(gold, values.subset);

const context = runContext(
  `pnpm --filter @kit/eval eval:retrieval ${argv.join(' ')}`.trim(),
);
const conn = findEvalConnection();
const evaluate = () =>
  runRetrievalEval(conn, corpus, gold, {
    label,
    note: values.note,
    chunker: values.chunker as ChunkerName,
    ollamaUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
    questionIds,
    reranker: values.reranker
      ? new HttpReranker({ baseUrl: values.reranker })
      : undefined,
    log: (m) => process.stdout.write(`${m}\n`),
  });
const embeddingModel = values['embedding-model'];
const run = embeddingModel
  ? await withActiveEmbeddingModel(conn, embeddingModel, evaluate)
  : await evaluate();

const dir = join(REPO_ROOT, 'reports', 'eval');
mkdirSync(dir, { recursive: true });
const file = join(dir, `retrieval-${label}.json`);
writeFileSync(
  file,
  `${JSON.stringify({ context, subset: values.subset ?? 'full', run }, null, 2)}\n`,
);
process.stdout.write(`Saved ${file}\n`);
writeMarkdownReport();

if (values.gate) {
  const failures = gateFailures(run, CI_GATE);
  if (failures.length) {
    process.stderr.write(
      `Evaluation gate failed:\n${failures.map((f) => `- ${f}`).join('\n')}\n`,
    );
    process.exitCode = 1;
  } else {
    process.stdout.write('Evaluation gate passed.\n');
  }
}
