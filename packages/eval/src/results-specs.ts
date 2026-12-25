/**
 * The numbers of docs/RESULTS.md and where each one is read from. Add a row
 * here before quoting a new number anywhere in the README, the docs or the video.
 */
import { type ResultSpec } from './results';
import { type Dependency, type EquivalenceCheck } from './validity';

type Path = ResultSpec['path'];

const withInterval = (path: Path): Pick<ResultSpec, 'path' | 'interval'> => ({
  path: [...path, 'mean'],
  interval: { low: [...path, 'low'], high: [...path, 'high'] },
});

const retrieval = (
  section: string,
  label: string,
  source: string,
  mode: string,
  subset?: string,
): ResultSpec[] => {
  const base: Path = subset
    ? ['run', 'modes', mode, 'bySubset', subset]
    : ['run', 'modes', mode, 'summary'];
  return [
    {
      section,
      metric: `${label} recall@5`,
      source,
      format: 'ratio',
      ...withInterval([...base, 'recall', '@5']),
    },
    {
      section,
      metric: `${label} MRR@10`,
      source,
      format: 'ratio',
      ...withInterval([...base, 'mrr']),
    },
  ];
};

const RETRIEVAL_FINAL = 'reports/eval/retrieval-final.json';
const BAKEOFF = 'reports/eval/embeddings-bakeoff.json';
const ANSWERS_FINAL = 'reports/eval/answers-gemma4-e4b-text.json';
/** Section title for ANSWERS_FINAL; a test checks it against the report's `subset`. */
export const ANSWERS_SECTION =
  'Grounded answers (gemma4-e4b-text, CI subset: 68 question and user pairs)';

const CPU_GPU = 'reports/perf/cpu-gpu.json';
const VRAM_BEFORE = 'reports/eval/answers-vram-before.json';
const VRAM_AFTER = 'reports/eval/answers-vram-after.json';

const EMBEDDERS = [
  'bge-m3',
  'nomic-embed-text-v1.5',
  'qwen3-embedding-0.6b',
  'embeddinggemma-300m',
];
const RERANKERS = [
  'bge-reranker-v2-m3',
  'qwen3-reranker-0.6b',
  'mxbai-rerank-large-v2',
];
/** Context printed under a section heading in docs/RESULTS.md. */
export const SECTION_NOTES: Readonly<Record<string, string>> = {
  'Document verifier':
    'Accuracy counts a met or partial verdict as correct for a requirement the procedure fully addresses, so it is lenient: the verifier reports most fully addressed requirements as partial. The rows below show this.',
  'LLM bake-off':
    'The Qwen rows come from the bake-off run; the Gemma row is the final run of the selected model, made later with the current prompts (see the Commit column). The bake-off table with all three models on one commit is in `reports/model_selection.md`.',
};

const LLMS = ['gemma4-e4b-text', 'qwen3.5-4b', 'qwen3.5-9b'];

export const RESULT_SPECS: ResultSpec[] = [
  // Retrieval: baselines (keyword only, dense only, threshold hybrid) and the
  // application path, all from one run on the same index.
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Keyword only (BM25)',
    RETRIEVAL_FINAL,
    'bm25',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Dense only (BGE-M3)',
    RETRIEVAL_FINAL,
    'dense',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Threshold hybrid with ts_rank_cd (baseline)',
    RETRIEVAL_FINAL,
    'tsrank-hybrid',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Final hybrid without reranker',
    RETRIEVAL_FINAL,
    'hybrid',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Final hybrid + reranker',
    RETRIEVAL_FINAL,
    'rerank',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Final, paraphrase questions,',
    RETRIEVAL_FINAL,
    'rerank',
    'paraphrase',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Final, two-document questions,',
    RETRIEVAL_FINAL,
    'rerank',
    'multi-doc',
  ),
  ...retrieval(
    'Retrieval (173-question gold set)',
    'Final, ISO 9001 vs IATF 16949 questions,',
    RETRIEVAL_FINAL,
    'rerank',
    'near-duplicate',
  ),
  {
    section: 'Retrieval (173-question gold set)',
    metric: 'Final retrieval latency p95 (hybrid + reranker)',
    source: RETRIEVAL_FINAL,
    path: ['run', 'modes', 'rerank', 'latencyMs', 'p95'],
    format: 'ms',
  },
  {
    section: 'Retrieval (173-question gold set)',
    metric: 'Low-clearance queries that returned a restricted chunk',
    source: RETRIEVAL_FINAL,
    path: ['run', 'modes', 'rerank', 'leakage', 'leakedQueries'],
    format: 'count',
  },

  // Embedding bake-off.
  {
    section: 'Embedding bake-off',
    metric: 'Winner by the pre-registered rule',
    source: BAKEOFF,
    path: ['winner'],
    format: 'text',
  },
  ...EMBEDDERS.flatMap((m): ResultSpec[] => [
    {
      section: 'Embedding bake-off',
      metric: `${m} recall@5`,
      source: BAKEOFF,
      format: 'ratio',
      ...withInterval(['results', `[label=${m}]`, 'summary', 'recall', '@5']),
    },
    {
      section: 'Embedding bake-off',
      metric: `${m} MRR@10`,
      source: BAKEOFF,
      format: 'ratio',
      ...withInterval(['results', `[label=${m}]`, 'summary', 'mrr']),
    },
  ]),
  ...EMBEDDERS.filter((m) => m !== 'bge-m3').flatMap((m): ResultSpec[] => [
    {
      section: 'Embedding bake-off',
      metric: `bge-m3 minus ${m}, recall@5 (paired)`,
      source: BAKEOFF,
      format: 'ratio',
      ...withInterval(['comparisons', m, 'recallAt5']),
    },
    {
      section: 'Embedding bake-off',
      metric: `bge-m3 minus ${m}, MRR@10 (paired)`,
      source: BAKEOFF,
      format: 'ratio',
      ...withInterval(['comparisons', m, 'mrrAt10']),
    },
    {
      section: 'Embedding bake-off',
      metric: `bge-m3 vs ${m}, reading`,
      source: BAKEOFF,
      path: ['comparisons', m, 'reading'],
      format: 'text',
    },
  ]),

  // Reranker bake-off (same retrieval run, rerank mode).
  ...RERANKERS.flatMap((r): ResultSpec[] => [
    ...retrieval(
      'Reranker bake-off',
      r,
      `reports/eval/retrieval-rerank-${r}.json`,
      'rerank',
    ),
    {
      section: 'Reranker bake-off',
      metric: `${r} latency p95, 50 candidates`,
      source: `reports/rerank/latency-rerank-${r}-50.json`,
      path: ['server_ms', 'p95'],
      format: 'ms',
    },
  ]),

  // Grounded answers with the application's model (CI-subset re-run at f377bb0).
  ...[
    ['Abstention accuracy', 'abstentionAccuracy'],
    ['Answer rate on answerable questions', 'answerRate'],
    ['Citation precision (document)', 'citationPrecisionDocument'],
    ['Citation precision (passage)', 'citationPrecisionPassage'],
    ['Grounded hit rate', 'groundedHitRate'],
    ['Supported sentence rate', 'supportedSentenceRate'],
  ].map(
    ([metric, key]): ResultSpec => ({
      section: ANSWERS_SECTION,
      metric: metric!,
      source: ANSWERS_FINAL,
      path: ['run', 'summary', key!],
      format: 'ratio',
    }),
  ),
  {
    section: ANSWERS_SECTION,
    metric: 'Time to first token p95 (retrieval + model, as the user waits)',
    source: ANSWERS_FINAL,
    path: ['run', 'summary', 'latencyMs', 'firstTokenP95'],
    format: 'ms',
  },
  {
    section: ANSWERS_SECTION,
    metric: 'Model time to first token p95 (after retrieval)',
    source: ANSWERS_FINAL,
    path: ['run', 'summary', 'latencyMs', 'timeToFirstTokenP95'],
    format: 'ms',
  },
  {
    section: ANSWERS_SECTION,
    metric: 'Full answer p95',
    source: ANSWERS_FINAL,
    path: ['run', 'summary', 'latencyMs', 'totalP95'],
    format: 'ms',
  },
  {
    section: ANSWERS_SECTION,
    metric: 'PFMEA rows schema-valid on first generation',
    source: ANSWERS_FINAL,
    path: ['run', 'pfmea', 'summary', 'firstPassValidRate'],
    format: 'ratio',
  },
  {
    section: ANSWERS_SECTION,
    metric: 'PFMEA rows valid after repair',
    source: ANSWERS_FINAL,
    path: ['run', 'pfmea', 'summary', 'validAfterRepairRate'],
    format: 'ratio',
  },

  // LLM bake-off.
  ...LLMS.flatMap((m): ResultSpec[] => [
    {
      section: 'LLM bake-off',
      metric: `${m} abstention accuracy`,
      source: `reports/eval/answers-${m}.json`,
      path: ['run', 'summary', 'abstentionAccuracy'],
      format: 'ratio',
    },
    {
      section: 'LLM bake-off',
      metric: `${m} citation precision (document)`,
      source: `reports/eval/answers-${m}.json`,
      path: ['run', 'summary', 'citationPrecisionDocument'],
      format: 'ratio',
    },
    {
      section: 'LLM bake-off',
      metric: `${m} time to first token p95 (retrieval + model)`,
      source: `reports/eval/answers-${m}.json`,
      path: ['run', 'summary', 'latencyMs', 'firstTokenP95'],
      format: 'ms',
    },
    {
      section: 'LLM bake-off',
      metric: `${m} full answer p95`,
      source: `reports/eval/answers-${m}.json`,
      path: ['run', 'summary', 'latencyMs', 'totalP95'],
      format: 'ms',
    },
  ]),

  // Calibrated abstention.
  {
    section: 'Calibrated abstention',
    metric: 'Decision accuracy, calibrated model (cross-validated)',
    source: 'reports/eval/abstention-final.json',
    format: 'ratio',
    ...withInterval(['calibrated', 'accuracy']),
  },
  {
    section: 'Calibrated abstention',
    metric: 'Decision accuracy, fixed similarity rule (baseline)',
    source: 'reports/eval/abstention-final.json',
    format: 'ratio',
    ...withInterval(['similarityRule', 'accuracy']),
  },
  {
    section: 'Calibrated abstention',
    metric: 'Brier score',
    source: 'reports/eval/abstention-final.json',
    path: ['brier'],
    format: 'ratio',
  },
  {
    section: 'Calibrated abstention',
    metric: 'Expected calibration error',
    source: 'reports/eval/abstention-final.json',
    path: ['ece'],
    format: 'ratio',
  },

  // Access control.
  {
    section: 'Access control',
    metric: 'Adversarial search calls',
    source: 'reports/eval/leakage.json',
    path: ['run', 'totalCalls'],
    format: 'count',
  },
  {
    section: 'Access control',
    metric: 'Restricted rows leaked',
    source: 'reports/eval/leakage.json',
    path: ['run', 'totalLeakedRows'],
    format: 'count',
  },
  {
    section: 'Access control',
    metric: 'Control without row-level security: hybrid search calls',
    source: 'reports/eval/leakage.json',
    path: ['run', 'control', 'search_chunks_hybrid', 'calls'],
    format: 'count',
  },
  {
    section: 'Access control',
    metric:
      'Control without row-level security: calls reaching restricted rows',
    source: 'reports/eval/leakage.json',
    path: ['run', 'control', 'search_chunks_hybrid', 'callsReachingRestricted'],
    format: 'count',
  },
  {
    section: 'Access control',
    metric: 'Control without row-level security: restricted rows returned',
    source: 'reports/eval/leakage.json',
    path: ['run', 'control', 'search_chunks_hybrid', 'restrictedRows'],
    format: 'count',
  },

  {
    section: 'Access control',
    metric: 'Enforced, low clearance: hybrid search calls',
    source: 'reports/eval/leakage.json',
    path: ['run', 'levels', 'low', 'search_chunks_hybrid', 'calls'],
    format: 'count',
  },
  {
    section: 'Access control',
    metric:
      'Enforced, low clearance: hybrid calls that returned a restricted row',
    source: 'reports/eval/leakage.json',
    path: ['run', 'levels', 'low', 'search_chunks_hybrid', 'leakedCalls'],
    format: 'count',
  },
  // CPU vs GPU on the same laptop.
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Embedding throughput, CPU (chunks/s)',
    source: CPU_GPU,
    path: ['embedding', 'cpu', 'chunks_per_s'],
    format: 'rate',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Time to first token p95, CPU',
    source: CPU_GPU,
    path: ['answers', 'cpu', 'ttft_ms', 'p95'],
    format: 'ms',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Full answer p95, CPU',
    source: CPU_GPU,
    path: ['answers', 'cpu', 'total_ms', 'p95'],
    format: 'ms',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Generation speed, CPU (tokens/s, median)',
    source: CPU_GPU,
    path: ['answers', 'cpu', 'tokens_per_s_median'],
    format: 'rate',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Embedding throughput, GPU (chunks/s)',
    source: CPU_GPU,
    path: ['embedding', 'gpu', 'chunks_per_s'],
    format: 'rate',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Time to first token p95, GPU',
    source: CPU_GPU,
    path: ['answers', 'gpu', 'ttft_ms', 'p95'],
    format: 'ms',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Full answer p95, GPU',
    source: CPU_GPU,
    path: ['answers', 'gpu', 'total_ms', 'p95'],
    format: 'ms',
  },
  {
    section: 'CPU vs GPU (RTX 5060 laptop)',
    metric: 'Generation speed, GPU (tokens/s, median)',
    source: CPU_GPU,
    path: ['answers', 'gpu', 'tokens_per_s_median'],
    format: 'rate',
  },

  // Document verifier.
  {
    section: 'Document verifier',
    metric: 'Accuracy on the verifier cases',
    source: 'reports/eval/verifier-gemma4-e4b-text.json',
    format: 'ratio',
    ...withInterval(['summary', 'accuracy']),
  },
  {
    section: 'Document verifier',
    metric: 'Gap recall',
    source: 'reports/eval/verifier-gemma4-e4b-text.json',
    path: ['summary', 'gapRecall'],
    format: 'ratio',
  },
  {
    section: 'Document verifier',
    metric: 'Fully addressed cases',
    source: 'reports/eval/verifier-gemma4-e4b-text.json',
    path: ['summary', 'byExpected', 'addressed'],
    format: 'count',
  },
  {
    section: 'Document verifier',
    metric: 'Fully addressed cases reported met (the rest reported partial)',
    source: 'reports/eval/verifier-gemma4-e4b-text.json',
    path: ['summary', 'confusion', 'addressed', 'met'],
    format: 'count',
  },
  {
    section: 'Document verifier',
    metric:
      'Partial precision (share of partial verdicts that are truly partial)',
    source: 'reports/eval/verifier-gemma4-e4b-text.json',
    path: ['summary', 'partialPrecision'],
    format: 'ratio',
  },

  // GPU memory and latency of the local stack.
  {
    section: 'GPU memory and latency',
    metric: 'Free VRAM, all models loaded, multimodal LLM with GPU embeddings',
    source: 'reports/vram/stack-before.json',
    path: ['free_mib_all_loaded'],
    format: 'mib',
  },
  {
    section: 'GPU memory and latency',
    metric: 'Free VRAM, all models loaded, text-only LLM with CPU embeddings',
    source: 'reports/vram/stack-after.json',
    path: ['free_mib_all_loaded'],
    format: 'mib',
  },
  {
    section: 'GPU memory and latency',
    metric: 'Peak VRAM used while recording the demo',
    source: 'reports/vram/recording.json',
    path: ['peak_used_mib'],
    format: 'mib',
  },
  {
    section: 'GPU memory and latency',
    metric:
      'Time to first token p95 (retrieval + model), CI subset, multimodal LLM',
    source: VRAM_BEFORE,
    path: ['run', 'summary', 'latencyMs', 'firstTokenP95'],
    format: 'ms',
  },
  {
    section: 'GPU memory and latency',
    metric:
      'Time to first token p95 (retrieval + model), CI subset, text-only LLM',
    source: VRAM_AFTER,
    path: ['run', 'summary', 'latencyMs', 'firstTokenP95'],
    format: 'ms',
  },
  {
    section: 'GPU memory and latency',
    metric: 'Full answer p95, CI subset, multimodal LLM',
    source: VRAM_BEFORE,
    path: ['run', 'summary', 'latencyMs', 'totalP95'],
    format: 'ms',
  },
  {
    section: 'GPU memory and latency',
    metric: 'Full answer p95, CI subset, text-only LLM',
    source: VRAM_AFTER,
    path: ['run', 'summary', 'latencyMs', 'totalP95'],
    format: 'ms',
  },
  {
    section: 'GPU memory and latency',
    metric: 'Reranker p95, 30 candidates, GPU',
    source: 'reports/vram/rerank-gpu-30.json',
    path: ['server_ms', 'p95'],
    format: 'ms',
  },
  {
    section: 'GPU memory and latency',
    metric: 'Reranker p95, 30 candidates, CPU',
    source: 'reports/vram/rerank-cpu-30.json',
    path: ['server_ms', 'p95'],
    format: 'ms',
  },

  // Tests.
  {
    section: 'Tests',
    metric: 'Unit tests (Vitest, node:test and unittest)',
    source: 'reports/tests.json',
    path: ['unitTests'],
    format: 'count',
  },
  {
    section: 'Tests',
    metric: 'pgTAP assertions',
    source: 'reports/tests.json',
    path: ['suites', 'pgtap', 'tests'],
    format: 'count',
  },
  {
    section: 'Tests',
    metric: 'Failed tests',
    source: 'reports/tests.json',
    path: ['failed'],
    format: 'count',
  },
  ...(['llm', 'ingestion', 'quality', 'eval'] as const).flatMap(
    (p): ResultSpec[] => [
      {
        section: 'Tests',
        metric: `${p} line coverage`,
        source: 'reports/tests.json',
        path: ['suites', p, 'coverage', 'lines'],
        format: 'percent',
      },
      {
        section: 'Tests',
        metric: `${p} branch coverage`,
        source: 'reports/tests.json',
        path: ['suites', p, 'coverage', 'branches'],
        format: 'percent',
      },
    ],
  ),
];

/** Migrations that define what search reads: the search functions, chunks, documents and embedding models. */
const SEARCH_MIGRATIONS =
  /search_chunks|document_chunks|embedding_models|on public\.documents\b/i;
/** The leakage run also depends on how a reader's role and clearance are stored. */
const ACCESS_MIGRATIONS =
  /search_chunks|document_chunks|embedding_models|on public\.documents\b|public\.accounts\b/i;

const EVAL_DATA = ['packages/eval/gold/', 'packages/eval/corpus/'];
/**
 * The reranker as the evaluations run it: its code and locked dependencies.
 * Its Dockerfile and README only package or describe it for the Docker stack.
 */
export const RERANKER = [
  'services/reranker/src/',
  'services/reranker/pyproject.toml',
  'services/reranker/uv.lock',
];
const cli = (name: string) => `packages/eval/src/cli/${name}.ts`;

/**
 * Smoke evaluations that reproduced saved reports after a change that touched
 * their code without changing what they measure. See validityBase and
 * scripts/compare_smoke.py; each evidence file lists the questions compared.
 */
export const EQUIVALENCE_CHECKS: EquivalenceCheck[] = [
  {
    // Renames and rewording only; the 10-question smoke retrieval run gives
    // the same ranks as retrieval-final.json for every question and mode.
    source: /^reports\/eval\/(retrieval|abstention)-.+\.json$/,
    commit: '01460d1',
    evidence: 'reports/eval/smoke/retrieval-equivalence.json',
  },
  {
    // Same check for the answer runs: every deterministic field matches, and
    // the model fields differ less than two repeats at the same commit do.
    source: /^reports\/eval\/answers-.+\.json$/,
    commit: '01460d1',
    evidence: 'reports/eval/smoke/answers-equivalence.json',
  },
];

/**
 * What each report depends on, by report path. Every source of RESULT_SPECS
 * must match one rule; the results command refuses a source without one.
 */
const DEPENDENCY_RULES: Array<{ pattern: RegExp; dependency: Dependency }> = [
  {
    pattern: /^reports\/eval\/retrieval-.+\.json$/,
    dependency: {
      entries: [cli('retrieval')],
      extra: [...EVAL_DATA, ...RERANKER],
      migrations: SEARCH_MIGRATIONS,
    },
  },
  {
    pattern: /^reports\/eval\/embeddings-bakeoff\.json$/,
    dependency: {
      entries: [cli('embeddings')],
      extra: EVAL_DATA,
      migrations: SEARCH_MIGRATIONS,
    },
  },
  {
    pattern: /^reports\/eval\/answers-.+\.json$/,
    dependency: {
      entries: [cli('answers')],
      extra: [...EVAL_DATA, ...RERANKER, 'scripts/setup-ollama-models.mjs'],
      migrations: SEARCH_MIGRATIONS,
    },
  },
  {
    pattern: /^reports\/eval\/abstention-.+\.json$/,
    dependency: {
      entries: [cli('abstention')],
      extra: EVAL_DATA,
      migrations: SEARCH_MIGRATIONS,
    },
  },
  {
    pattern: /^reports\/eval\/leakage\.json$/,
    dependency: {
      entries: [cli('leakage')],
      extra: EVAL_DATA,
      migrations: ACCESS_MIGRATIONS,
    },
  },
  {
    pattern: /^reports\/eval\/verifier-.+\.json$/,
    dependency: {
      entries: [cli('verifier')],
      extra: [...EVAL_DATA, 'scripts/setup-ollama-models.mjs'],
    },
  },
  {
    pattern: /^reports\/(rerank\/latency-.+|vram\/rerank-.+)\.json$/,
    dependency: { entries: ['scripts/rerank_latency.py'], extra: RERANKER },
  },
  {
    pattern: /^reports\/vram\/stack-.+\.json$/,
    dependency: {
      entries: ['scripts/vram_stack.py'],
      extra: [...RERANKER, 'scripts/setup-ollama-models.mjs'],
    },
  },
  {
    // The recording drives the whole web app.
    pattern: /^reports\/vram\/recording\.json$/,
    dependency: {
      entries: ['scripts/vram_record.py'],
      extra: [
        'apps/web/',
        'apps/e2e/recording/',
        'packages/',
        ...RERANKER,
        'scripts/setup-ollama-models.mjs',
      ],
    },
  },
  {
    pattern: /^reports\/perf\/cpu-gpu\.json$/,
    dependency: {
      entries: ['scripts/bench/ollama_cpu_gpu.py'],
      extra: ['scripts/setup-ollama-models.mjs'],
    },
  },
  {
    // Test counts change with any code or test.
    pattern: /^reports\/tests\.json$/,
    dependency: {
      entries: ['scripts/test_summary.py'],
      extra: ['apps/', 'packages/', 'supabase/', 'services/'],
      includeTests: true,
    },
  },
];

export function dependencyFor(source: string): Dependency | undefined {
  return DEPENDENCY_RULES.find((rule) => rule.pattern.test(source))?.dependency;
}
