/**
 * Embedding bake-off (CLAUDE.md B.9): dense retrieval quality, throughput and
 * latency of each candidate embedding model on the same clause chunks and
 * gold questions as the database evaluation.
 *
 * The comparison runs in memory so that every candidate sees identical chunks
 * without a re-index of the database per model. Candidate chunks
 * are filtered by the asker's clearance exactly as row-level security does,
 * and ranking is exact cosine similarity (the database uses an HNSW index,
 * which can only lose recall relative to this).
 */
import {
  type EmbeddingModelRow,
  OllamaEmbeddingProvider,
} from '@kit/ingestion/embeddings';

import { percentile } from './answer-metrics';
import { type CorpusDocument, canRead } from './corpus';
import { GOLD_CATEGORIES, type GoldCategory, type GoldSet } from './gold';
import {
  MRR_AT_10,
  type PairedDifference,
  type QuestionOutcome,
  RECALL_AT_5,
  type RetrievalSummary,
  type RetrievedChunk,
  firstRelevantRank,
  isRelevantDocument,
  pairedDifference,
  summarize,
} from './metrics';
import { CHUNKERS, TOP_K } from './retrieval';

export interface CandidateModel {
  label: string;
  /** Ollama model tag. */
  ollamaModel: string;
  dimension: number;
  queryPrefix: string;
  documentPrefix: string;
  /** Licence as read on the model card, with the date of the check. */
  licence: string;
}

/** Task instruction for Qwen3-Embedding queries (the card recommends one per task, in English). */
const QWEN_TASK =
  'Given a question about a manufacturer\u2019s quality management documents, retrieve the passages that answer it';

/** Prompt formats copied from each model card (checked 2026-12-22). */
export const CANDIDATES: CandidateModel[] = [
  {
    label: 'nomic-embed-text-v1.5',
    ollamaModel: 'nomic-embed-text',
    dimension: 768,
    queryPrefix: 'search_query: ',
    documentPrefix: 'search_document: ',
    licence: 'Apache-2.0',
  },
  {
    label: 'qwen3-embedding-0.6b',
    ollamaModel: 'qwen3-embedding:0.6b',
    dimension: 1024,
    queryPrefix: `Instruct: ${QWEN_TASK}\nQuery:`,
    documentPrefix: '',
    licence: 'Apache-2.0',
  },
  {
    label: 'bge-m3',
    ollamaModel: 'bge-m3',
    dimension: 1024,
    queryPrefix: '',
    documentPrefix: '',
    licence: 'MIT',
  },
  {
    label: 'embeddinggemma-300m',
    ollamaModel: 'embeddinggemma:300m',
    dimension: 768,
    queryPrefix: 'task: search result | query: ',
    documentPrefix: 'title: none | text: ',
    licence: 'Gemma Terms of Use',
  },
];

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

export interface IndexedChunk extends RetrievedChunk {
  criticality: CorpusDocument['criticality'];
  vector: number[];
}

/** Top-k chunks by cosine similarity among those the clearance can read. */
export function rankChunks(
  query: number[],
  chunks: IndexedChunk[],
  clearance: CorpusDocument['criticality'],
  k = TOP_K,
): IndexedChunk[] {
  return chunks
    .filter((c) => canRead(clearance, c.criticality))
    .map((c) => ({ c, s: cosine(query, c.vector) }))
    .sort((x, y) => y.s - x.s)
    .slice(0, k)
    .map((x) => x.c);
}

export interface BakeoffResult {
  label: string;
  ollamaModel: string;
  dimension: number;
  licence: string;
  chunks: number;
  summary: RetrievalSummary;
  /** Summary per gold-set category (direct, paraphrase, multi-doc, near-duplicate). */
  byCategory: Partial<Record<GoldCategory, RetrievalSummary>>;
  outcomes: QuestionOutcome[];
  indexSeconds: number;
  chunksPerSecond: number;
  queryMsP50: number;
  queryMsP95: number;
}

type EmbedderFactory = (row: EmbeddingModelRow) => {
  embedQuery(t: string): Promise<number[]>;
  embedDocuments(t: string[]): Promise<number[][]>;
};

export async function runEmbeddingBakeoff(
  corpus: CorpusDocument[],
  gold: GoldSet,
  candidate: CandidateModel,
  options: {
    ollamaUrl: string;
    makeEmbedder?: EmbedderFactory;
    log?: (line: string) => void;
  },
): Promise<BakeoffResult> {
  const log = options.log ?? (() => undefined);
  const row: EmbeddingModelRow = {
    id: `bakeoff/${candidate.label}`,
    provider: 'ollama',
    model: candidate.ollamaModel,
    dimension: candidate.dimension,
    query_prefix: candidate.queryPrefix,
    document_prefix: candidate.documentPrefix,
  };
  const embedder = options.makeEmbedder
    ? options.makeEmbedder(row)
    : new OllamaEmbeddingProvider(row, { baseUrl: options.ollamaUrl });

  // Same text and chunker as the database fixture.
  const pieces = corpus.flatMap((doc) =>
    CHUNKERS.clause(
      `${doc.title}\n\n${doc.body}`,
      `${doc.id} ${doc.title}`,
    ).map((chunk) => ({ doc, content: chunk.content })),
  );
  await embedder.embedQuery('warm-up'); // loads the model before timing
  const start = performance.now();
  const vectors = await embedder.embedDocuments(pieces.map((p) => p.content));
  const indexSeconds = (performance.now() - start) / 1000;
  const chunks: IndexedChunk[] = pieces.map((p, i) => ({
    docId: p.doc.id,
    content: p.content,
    criticality: p.doc.criticality,
    vector: vectors[i]!,
  }));
  log(
    `${candidate.label}: ${chunks.length} chunks in ${indexSeconds.toFixed(1)} s`,
  );

  const outcomes: QuestionOutcome[] = [];
  const latencies: number[] = [];
  const scored = gold.questions.filter((x) => x.kind !== 'unanswerable');
  for (const q of scored) {
    const t0 = performance.now();
    const qv = await embedder.embedQuery(q.question);
    const ranked = rankChunks(qv, chunks, q.minClearance);
    latencies.push(performance.now() - t0);
    outcomes.push({
      id: q.id,
      rank: firstRelevantRank(q, ranked),
      docRank: firstRelevantRank(q, ranked, isRelevantDocument),
    });
  }
  return {
    label: candidate.label,
    ollamaModel: candidate.ollamaModel,
    dimension: candidate.dimension,
    licence: candidate.licence,
    chunks: chunks.length,
    summary: summarize(outcomes),
    byCategory: summarizeByCategory(scored, outcomes),
    outcomes,
    indexSeconds,
    chunksPerSecond: chunks.length / indexSeconds,
    queryMsP50: percentile(latencies, 0.5),
    queryMsP95: percentile(latencies, 0.95),
  };
}

export function summarizeByCategory(
  questions: GoldSet['questions'],
  outcomes: QuestionOutcome[],
): Partial<Record<GoldCategory, RetrievalSummary>> {
  const result: Partial<Record<GoldCategory, RetrievalSummary>> = {};
  for (const category of GOLD_CATEGORIES) {
    const ids = new Set(
      questions.filter((q) => q.category === category).map((q) => q.id),
    );
    const subset = outcomes.filter((o) => ids.has(o.id));
    if (subset.length) result[category] = summarize(subset);
  }
  return result;
}

/** Licences that allow a public portfolio project (CLAUDE.md B.9.2). */
export const PERMISSIVE_LICENCES = new Set(['Apache-2.0', 'MIT']);

/**
 * The rule written before the bake-off: among models with a permissive
 * licence (and that fit in VRAM, checked separately), the best recall@5,
 * then the best MRR@10. Returns undefined when no model qualifies.
 */
export function ruleWinner(
  results: BakeoffResult[],
): BakeoffResult | undefined {
  return results
    .filter((r) => PERMISSIVE_LICENCES.has(r.licence))
    .sort(
      (a, b) =>
        b.summary.recall['@5']!.mean - a.summary.recall['@5']!.mean ||
        b.summary.mrr.mean - a.summary.mrr.mean,
    )[0];
}

export interface WinnerComparison {
  other: string;
  recallAt5: PairedDifference;
  mrrAt10: PairedDifference;
}

/** Paired differences between the rule winner and every other model, on the same questions. */
export function compareWithWinner(
  winner: BakeoffResult,
  results: BakeoffResult[],
): WinnerComparison[] {
  return results
    .filter((r) => r.label !== winner.label)
    .map((r) => ({
      other: r.label,
      recallAt5: pairedDifference(winner.outcomes, r.outcomes, RECALL_AT_5),
      mrrAt10: pairedDifference(winner.outcomes, r.outcomes, MRR_AT_10),
    }));
}

/** Plain-English reading of a comparison, worded only as strongly as the interval allows. */
export function describeComparison(
  winner: string,
  c: WinnerComparison,
): string {
  const sig = c.recallAt5.significant || c.mrrAt10.significant;
  const ahead = c.mrrAt10.mean > 0 || c.recallAt5.mean > 0;
  if (sig && ahead && c.recallAt5.mean >= 0 && c.mrrAt10.mean >= 0)
    return `${winner} is ahead of ${c.other} (95 % interval of the difference excludes zero)`;
  if (sig)
    return `mixed: at least one difference with ${c.other} excludes zero, in opposite directions or against ${winner}`;
  if (ahead)
    return `${winner} matched or slightly exceeded ${c.other} (the interval of the difference includes zero)`;
  return `${winner} did not exceed ${c.other} (the interval of the difference includes zero)`;
}

export function renderBakeoffMarkdown(
  results: BakeoffResult[],
  vramMiB: Record<string, number | null>,
  context: {
    command: string;
    commit: string;
    dirty: boolean;
    diffHash?: string | null;
    date: string;
    cpu: string;
    gpu: string;
  },
): string {
  const f = (x: number) => x.toFixed(3);
  const lines = [
    '# Embedding bake-off',
    '',
    'Generated by `pnpm --filter @kit/eval eval:embeddings`. Do not edit by hand.',
    '',
    `- Command: \`${context.command}\``,
    `- Commit: \`${context.commit}\`${context.dirty ? ` (with uncommitted changes, diff ${context.diffHash ?? 'not recorded'})` : ''}; date ${context.date}`,
    `- Hardware: ${context.cpu}, GPU ${context.gpu}; models served by Ollama`,
    '',
    'Dense retrieval only, exact cosine over the clause chunks of the demo corpus, candidates filtered by the asker\u2019s clearance; scored questions of the gold set, 95 % bootstrap intervals over questions. Rule written before the run: best recall@5, then MRR@10, among models with a permissive licence that fit in VRAM next to the LLM and the reranker.',
    '',
    '| Model | Licence | Dim. | Recall@1 | Recall@5 | Recall@10 | MRR@10 | Doc recall@5 | Index chunks/s | Query p50 / p95 ms | VRAM MiB (nvidia-smi delta) |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of results) {
    const s = r.summary;
    const iv = (x: { mean: number; low: number; high: number }) =>
      `${f(x.mean)} [${x.low.toFixed(2)}, ${x.high.toFixed(2)}]`;
    const vram = vramMiB[r.label];
    lines.push(
      `| ${r.label} (\`${r.ollamaModel}\`) | ${r.licence} | ${r.dimension} | ${f(s.recall['@1']!.mean)} | ${iv(s.recall['@5']!)} | ${f(s.recall['@10']!.mean)} | ${iv(s.mrr)} | ${f(s.docRecallAt5.mean)} | ${r.chunksPerSecond.toFixed(1)} | ${r.queryMsP50.toFixed(0)} / ${r.queryMsP95.toFixed(0)} | ${vram === null || vram === undefined ? 'n/a' : vram.toLocaleString('en-US')} |`,
    );
  }

  const categories = GOLD_CATEGORIES.filter((c) =>
    results.some((r) => r.byCategory[c]),
  );
  if (categories.length) {
    lines.push(
      '',
      '## By question category',
      '',
      'Recall@5 / MRR@10 per category of the gold set (number of scored questions in brackets).',
      '',
    );
    lines.push(
      `| Model | ${categories.map((c) => `${c} (${results[0]?.byCategory[c]?.questions ?? 0})`).join(' | ')} |`,
    );
    lines.push(`|---|${categories.map(() => '---').join('|')}|`);
    for (const r of results) {
      lines.push(
        `| ${r.label} | ${categories
          .map((c) => {
            const x = r.byCategory[c];
            return x ? `${f(x.recall['@5']!.mean)} / ${f(x.mrr.mean)}` : 'n/a';
          })
          .join(' | ')} |`,
      );
    }
  }

  const winner = ruleWinner(results);
  if (winner) {
    const d = (x: PairedDifference) =>
      `${x.mean >= 0 ? '+' : ''}${f(x.mean)} [${x.low >= 0 ? '+' : ''}${x.low.toFixed(3)}, ${x.high >= 0 ? '+' : ''}${x.high.toFixed(3)}]`;
    lines.push(
      '',
      '## Rule winner and paired comparison',
      '',
      `Rule winner: **${winner.label}**. Differences are ${winner.label} minus the other model on the same questions, with a paired bootstrap 95 % interval; better / worse / tied counts are per question for MRR@10.`,
      '',
    );
    lines.push(
      '| Compared with | Recall@5 difference | MRR@10 difference | Better / worse / tied | Reading |',
      '|---|---|---|---|---|',
    );
    for (const c of compareWithWinner(winner, results)) {
      lines.push(
        `| ${c.other} | ${d(c.recallAt5)} | ${d(c.mrrAt10)} | ${c.mrrAt10.better} / ${c.mrrAt10.worse} / ${c.mrrAt10.ties} | ${describeComparison(winner.label, c)} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
