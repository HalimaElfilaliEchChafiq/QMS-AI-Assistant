/**
 * pnpm --filter @kit/eval eval:leakage [--chunker clause]
 *
 * Runs the adversarial criticality-leakage evaluation against the local
 * Supabase stack, writes reports/eval/leakage.json and reports/leakage.md,
 * and exits with status 1 when any restricted row reaches a caller.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { loadCorpus } from '../corpus';
import {
  leakageFailures,
  renderLeakageMarkdown,
  runLeakageEval,
} from '../leakage';
import { CHUNKERS, type ChunkerName } from '../retrieval';
import { runContext } from '../run-context';
import { REPO_ROOT, findEvalConnection } from '../supabase';

const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: { chunker: { type: 'string', default: 'clause' } },
  allowPositionals: true,
});
if (!(values.chunker! in CHUNKERS))
  throw new Error(
    `Unknown chunker "${values.chunker}". Known: ${Object.keys(CHUNKERS).join(', ')}`,
  );

const context = runContext(
  `pnpm --filter @kit/eval eval:leakage ${argv.join(' ')}`.trim(),
);
const run = await runLeakageEval(findEvalConnection(), loadCorpus(), {
  chunker: CHUNKERS[values.chunker as ChunkerName],
  ollamaUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
  log: (m) => process.stdout.write(`${m}\n`),
});

const dir = join(REPO_ROOT, 'reports', 'eval');
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, 'leakage.json'),
  `${JSON.stringify({ context, run }, null, 2)}\n`,
);
writeFileSync(
  join(REPO_ROOT, 'reports', 'leakage.md'),
  renderLeakageMarkdown(run, context),
);
process.stdout.write(
  `Calls ${run.totalCalls}, leaked rows ${run.totalLeakedRows}. Saved reports/leakage.md\n`,
);
const failures = leakageFailures(run);
if (failures.length)
  process.stderr.write(
    `Leakage evaluation not conclusive:\n${failures.map((f) => `- ${f}`).join('\n')}\n`,
  );
if (failures.length) process.exitCode = 1;
