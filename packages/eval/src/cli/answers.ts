/**
 * pnpm --filter @kit/eval eval:answers --label qwen3.5-9b --model qwen3.5:9b [--think off] [--subset ci] [--reranker http://127.0.0.1:8090] [--no-pfmea]
 *
 * Ingests the corpus, answers every gold question through the chat path with
 * the given Ollama model, and writes reports/eval/answers-<label>.json with
 * provenance and the VRAM Ollama reported for the model.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { HttpReranker } from '@kit/ingestion/rerank';
import { getAbstentionModel } from '@kit/llm/abstention-loader';
import { OllamaProvider } from '@kit/llm/providers';

import { writeAnswerReport } from '../answer-report';
import { loadPfmeaScenarios, runAnswerEval } from '../answers';
import { loadCorpus } from '../corpus';
import { withEvalFixture } from '../fixture';
import { goldSetProblems, loadGoldSet } from '../gold';
import { CHUNKERS } from '../retrieval';
import { runContext } from '../run-context';
import { subsetIds } from '../subset';
import { REPO_ROOT, findEvalConnection } from '../supabase';

/** A long structured answer on a laptop GPU can take minutes; this bounds a hung model. */
const LLM_TIMEOUT_MS = 300_000;

const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: {
    label: { type: 'string' },
    model: { type: 'string' },
    subset: { type: 'string' },
    reranker: { type: 'string' },
    'no-pfmea': { type: 'boolean', default: false },
    /** on or off: a reasoning model's thinking phase; unset keeps the model default. */
    think: { type: 'string' },
  },
  allowPositionals: true,
});

const label = values.label;
if (!label || !/^[a-z0-9.-]+$/.test(label))
  throw new Error(
    '--label is required (lowercase letters, digits, dots and dashes).',
  );
if (!values.model)
  throw new Error(
    '--model is required (an Ollama model name, for example qwen3.5:9b).',
  );

const ollamaUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
const corpus = loadCorpus();
const gold = loadGoldSet();
const problems = goldSetProblems(gold, corpus);
if (problems.length)
  throw new Error(
    `The gold set does not match the corpus:\n${problems.join('\n')}`,
  );
const questionIds = subsetIds(gold, values.subset);

const log = (m: string) => process.stdout.write(`${m}\n`);
const context = runContext(
  `pnpm --filter @kit/eval eval:answers ${argv.join(' ')}`.trim(),
);
if (
  values.think !== undefined &&
  values.think !== 'on' &&
  values.think !== 'off'
)
  throw new Error('--think accepts on or off.');
const think = values.think === undefined ? undefined : values.think === 'on';
const llm = new OllamaProvider({
  model: values.model,
  baseUrl: ollamaUrl,
  timeoutMs: LLM_TIMEOUT_MS,
  think,
});

const run = await withEvalFixture(
  findEvalConnection(),
  corpus,
  { chunker: CHUNKERS.clause, ollamaUrl, log },
  (fx) =>
    runAnswerEval(fx, gold, {
      label,
      llm,
      reranker: values.reranker
        ? new HttpReranker({ baseUrl: values.reranker })
        : null,
      abstentionModel: getAbstentionModel(),
      questionIds,
      pfmeaScenarios: values['no-pfmea'] ? undefined : loadPfmeaScenarios(),
      log,
    }),
);

/** VRAM Ollama reports for the model while it is still loaded. */
async function ollamaVramMb(model: string): Promise<number | null> {
  try {
    const response = await fetch(`${ollamaUrl}/api/ps`);
    const data = (await response.json()) as {
      models?: Array<{ name?: string; model?: string; size_vram?: number }>;
    };
    const entry = data.models?.find(
      (m) => m.name === model || m.model === model,
    );
    return entry?.size_vram !== undefined
      ? Math.round(entry.size_vram / 2 ** 20)
      : null;
  } catch {
    return null;
  }
}

const dir = join(REPO_ROOT, 'reports', 'eval');
mkdirSync(dir, { recursive: true });
const file = join(dir, `answers-${label}.json`);
writeFileSync(
  file,
  `${JSON.stringify({ context, subset: values.subset ?? 'full', think: values.think ?? 'model default', vramMb: await ollamaVramMb(values.model), run }, null, 2)}\n`,
);
const s = run.summary;
log(
  `abstention accuracy ${s.abstentionAccuracy.toFixed(3)}, citation precision (passage/document) ${s.citationPrecisionPassage.toFixed(3)}/${s.citationPrecisionDocument.toFixed(3)}, ` +
    `grounded hits ${s.groundedHitRate.toFixed(3)}, first token p95 ${s.latencyMs.firstTokenP95.toFixed(0)} ms, total p95 ${s.latencyMs.totalP95.toFixed(0)} ms`,
);
if (run.pfmea)
  log(
    `PFMEA first-pass valid ${run.pfmea.summary.firstPassValidRate.toFixed(3)}, after repair ${run.pfmea.summary.validAfterRepairRate.toFixed(3)}`,
  );
log(`Saved ${file}`);
log(`Wrote ${writeAnswerReport()}`);
