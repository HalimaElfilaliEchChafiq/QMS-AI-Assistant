/**
 * pnpm --filter @kit/eval eval:embeddings [--only label,label]
 *
 * Runs the embedding bake-off for each candidate in turn, measuring VRAM as
 * the nvidia-smi memory.used delta of the model loaded alone (other models of
 * this project unloaded first). Writes reports/eval/embeddings-bakeoff.json and
 * reports/embeddings.md.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { loadCorpus } from '../corpus';
import {
  CANDIDATES,
  compareWithWinner,
  describeComparison,
  renderBakeoffMarkdown,
  ruleWinner,
  runEmbeddingBakeoff,
} from '../embedding-bakeoff';
import { loadGoldSet } from '../gold';
import { runContext } from '../run-context';
import { REPO_ROOT } from '../supabase';

const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: { only: { type: 'string' } },
  allowPositionals: true,
});
const ollamaUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
/** Models of another project on the same Ollama server are never unloaded. */
const OTHER_PROJECT_PREFIX = 'helpdesk';
const SETTLE_MS = 5000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const gpuUsed = (): number | null => {
  try {
    return Number(
      execSync(
        'nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits',
        { encoding: 'utf8' },
      ).trim(),
    );
  } catch {
    return null;
  }
};
async function unloadOwnModels(): Promise<void> {
  const ps = (await (await fetch(`${ollamaUrl}/api/ps`)).json()) as {
    models: Array<{ name: string }>;
  };
  for (const m of ps.models.filter(
    (x) => !x.name.startsWith(OTHER_PROJECT_PREFIX),
  )) {
    await fetch(`${ollamaUrl}/api/generate`, {
      method: 'POST',
      body: JSON.stringify({ model: m.name, keep_alive: 0 }),
    });
  }
  await sleep(SETTLE_MS);
}

const only = values.only?.split(',');
const candidates = CANDIDATES.filter((c) => !only || only.includes(c.label));
const corpus = loadCorpus();
const gold = loadGoldSet();
const context = runContext(
  `pnpm --filter @kit/eval eval:embeddings ${argv.join(' ')}`.trim(),
);
const results = [];
const vram: Record<string, number | null> = {};
const vramLog: string[] = [];
for (const candidate of candidates) {
  await unloadOwnModels();
  const base = gpuUsed();
  const result = await runEmbeddingBakeoff(corpus, gold, candidate, {
    ollamaUrl,
    log: (m) => process.stdout.write(`${m}\n`),
  });
  const loaded = gpuUsed();
  vram[candidate.label] =
    base === null || loaded === null ? null : loaded - base;
  vramLog.push(`${candidate.label}: base ${base} MiB, loaded ${loaded} MiB`);
  process.stdout.write(
    `${candidate.label}: recall@5 ${result.summary.recall['@5']!.mean.toFixed(3)}, MRR@10 ${result.summary.mrr.mean.toFixed(3)}, ${result.chunksPerSecond.toFixed(1)} chunks/s, VRAM +${vram[candidate.label]} MiB\n`,
  );
  results.push(result);
}
await unloadOwnModels();

const dir = join(REPO_ROOT, 'reports', 'eval');
mkdirSync(dir, { recursive: true });
const winner = ruleWinner(results);
// Paired comparisons of the rule winner with every other candidate, saved so the reported wording can be traced.
const comparisons = winner
  ? Object.fromEntries(
      compareWithWinner(winner, results).map((c) => [
        c.other,
        { ...c, reading: describeComparison(winner.label, c) },
      ]),
    )
  : {};
writeFileSync(
  join(dir, 'embeddings-bakeoff.json'),
  `${JSON.stringify({ context, vramLog, vram, winner: winner?.label ?? null, comparisons, results }, null, 2)}\n`,
);
writeFileSync(
  join(REPO_ROOT, 'reports', 'embeddings.md'),
  renderBakeoffMarkdown(results, vram, context) +
    `\nVRAM measurement: ${vramLog.join('; ')}.\n`,
);
process.stdout.write('Saved reports/embeddings.md\n');
