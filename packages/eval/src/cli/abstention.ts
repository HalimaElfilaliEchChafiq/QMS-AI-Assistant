/**
 * pnpm --filter @kit/eval eval:abstention --run <label> [--mode rerank|hybrid] [--out <model.json>] [--report <report.md>]
 *
 * Fits the abstention model on the samples saved by a retrieval run
 * (reports/eval/retrieval-<label>.json), reports cross-validated metrics
 * against the fixed similarity rule in reports/abstention.md, and writes the
 * model fitted on all samples to packages/llm/data/abstention-model.json.
 * --out and --report (paths relative to the repository root) write elsewhere,
 * for the model of another embedding model.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  type AbstentionModel,
  FEATURE_NAMES,
  type FeatureName,
  abstentionModelSchema,
  retrievalFeatures,
  similarityRuleGuard,
} from '@kit/llm/abstention';

import { loadGoldSet } from '../gold';
import {
  DEFAULT_L2,
  brierScore,
  crossValidatedProbabilities,
  expectedCalibrationError,
  fitLogistic,
  reliabilityBins,
} from '../logistic';
import { bootstrapMean } from '../metrics';
import { type AbstentionSample, type RetrievalRun } from '../retrieval';
import { runContext } from '../run-context';
import { REPO_ROOT } from '../supabase';

export const CV_FOLDS = 5;
export const CV_SEED = 20261221;
/** Answer when the calibrated probability is at least this value. */
export const DECISION_THRESHOLD = 0.5;

const FEATURES_BY_MODE: Record<'rerank' | 'hybrid', FeatureName[]> = {
  rerank: ['topRerank', 'rerankMargin', 'topSimilarity', 'topBm25'],
  hybrid: ['topSimilarity', 'topBm25'],
};

const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: {
    run: { type: 'string' },
    mode: { type: 'string', default: 'rerank' },
    out: { type: 'string', default: 'packages/llm/data/abstention-model.json' },
    report: { type: 'string', default: 'reports/abstention.md' },
  },
});
const mode = values.mode as 'rerank' | 'hybrid';
if (!values.run || !(mode in FEATURES_BY_MODE))
  throw new Error(
    'Usage: eval:abstention --run <label> [--mode rerank|hybrid]',
  );

const runFile = join(
  REPO_ROOT,
  'reports',
  'eval',
  `retrieval-${values.run}.json`,
);
const saved = JSON.parse(readFileSync(runFile, 'utf8')) as {
  run: RetrievalRun;
  context: { commit: string };
};
const found: AbstentionSample[] | undefined = saved.run.modes[mode]?.abstention;
if (!found?.length)
  throw new Error(
    `${runFile} has no abstention samples for mode ${mode}; re-run the retrieval evaluation.`,
  );
const samples: AbstentionSample[] = found;

// Whether the asker may read the evidence: false for low-clearance askers of medium/high questions.
const minClearance = new Map(
  loadGoldSet().questions.map((q) => [q.id, q.minClearance]),
);
const cleared = (s: AbstentionSample) =>
  !(s.asker === 'low' && minClearance.get(s.id) !== 'low');

const featureNames = FEATURES_BY_MODE[mode];
const columns = featureNames.map((n) => FEATURE_NAMES.indexOf(n));
const x = samples.map((s) => {
  const all = retrievalFeatures(s.signals);
  return columns.map((c) => all[c]!);
});
const y = samples.map((s) => s.label);

const cv = crossValidatedProbabilities(x, y, CV_FOLDS, CV_SEED);
const calibrated = cv.map((p) => p >= DECISION_THRESHOLD);
const ruleDecisions = samples.map((s) => similarityRuleGuard(s.signals));

interface DecisionMetrics {
  accuracy: ReturnType<typeof bootstrapMean>;
  abstentionAccuracy: ReturnType<typeof bootstrapMean>;
  answerRate: ReturnType<typeof bootstrapMean>;
  abstainedUnanswerable: string;
  abstainedNotRetrieved: string;
  abstainedNoClearance: string;
}

function decisionMetrics(answers: boolean[]): DecisionMetrics {
  const correct = answers.map((a, i) => (a === (y[i] === 1) ? 1 : 0));
  const shouldAbstain = y
    .map((v, i) => [v, i] as const)
    .filter(([v]) => v === 0)
    .map(([, i]) => i);
  const shouldAnswer = y
    .map((v, i) => [v, i] as const)
    .filter(([v]) => v === 1)
    .map(([, i]) => i);
  const share = (filter: (s: AbstentionSample) => boolean) => {
    const idx = samples
      .map((s, i) => [s, i] as const)
      .filter(([s]) => filter(s))
      .map(([, i]) => i);
    return `${idx.filter((i) => !answers[i]).length} / ${idx.length}`;
  };
  return {
    accuracy: bootstrapMean(correct),
    abstentionAccuracy: bootstrapMean(
      shouldAbstain.map((i) => (answers[i] ? 0 : 1)),
    ),
    answerRate: bootstrapMean(shouldAnswer.map((i) => (answers[i] ? 1 : 0))),
    abstainedUnanswerable: share((s) => s.kind === 'unanswerable'),
    abstainedNotRetrieved: share(
      (s) => s.kind !== 'unanswerable' && cleared(s) && s.label === 0,
    ),
    abstainedNoClearance: share(
      (s) => s.kind !== 'unanswerable' && !cleared(s),
    ),
  };
}

const fmt = (i: ReturnType<typeof bootstrapMean>) =>
  `${i.mean.toFixed(3)} [${i.low.toFixed(2)}, ${i.high.toFixed(2)}]`;
const context = runContext(
  `pnpm --filter @kit/eval eval:abstention ${argv.join(' ')}`,
);
const calibratedMetrics = decisionMetrics(calibrated);
const similarityRuleMetrics = decisionMetrics(ruleDecisions);
const bins = reliabilityBins(cv, y);

const fit = fitLogistic(x, y, DEFAULT_L2);
const model: AbstentionModel = abstentionModelSchema.parse({
  version: 1,
  featureNames,
  mean: fit.mean,
  std: fit.std,
  weights: fit.weights,
  bias: fit.bias,
  threshold: DECISION_THRESHOLD,
  requiresReranker: featureNames.some(
    (n) => n.startsWith('rerank') || n === 'topRerank',
  ),
  embeddingModelId: saved.run.embeddingModel,
  provenance: {
    command: context.command,
    commit: context.commit,
    date: context.date,
    samples: samples.length,
    run: values.run,
  },
});

const modelPath = join(REPO_ROOT, values.out);
mkdirSync(dirname(modelPath), { recursive: true });
writeFileSync(modelPath, `${JSON.stringify(model, null, 2)}\n`);

const positives = y.filter((v) => v === 1).length;
const report = [
  '# Abstention calibration',
  '',
  'Generated by `pnpm --filter @kit/eval eval:abstention`. Do not edit by hand.',
  '',
  `- Command: \`${context.command}\``,
  `- Commit: \`${context.commit}\`${context.dirty ? ` (with uncommitted changes, diff ${context.diffHash ?? 'not recorded'})` : ''}; date ${context.date}; retrieval run \`${values.run}\` (commit \`${saved.context.commit}\`), mode \`${mode}\``,
  `- Embedding model of the retrieval run: \`${saved.run.embeddingModel}\` (the model applies only to searches embedded by it)`,
  `- Samples: ${samples.length} queries (${positives} answerable with the evidence in the top 5, ${samples.length - positives} that must be refused: unanswerable questions, questions whose evidence was not retrieved, and questions asked by a user without clearance for the evidence; for the last group retrieval correctly returned nothing from the restricted document, so refusing is the only grounded reply)`,
  `- Model: logistic regression on ${featureNames.map((n) => `\`${n}\``).join(', ')}; standardised features, L2 = ${DEFAULT_L2}; answer when p >= ${DECISION_THRESHOLD}`,
  `- Metrics are out-of-fold (${CV_FOLDS}-fold stratified cross-validation, seed ${CV_SEED}); brackets are 95 % bootstrap intervals. The similarity rule is the fixed baseline "answer when any dense similarity >= 0.35".`,
  '',
  '| Method | Accuracy | Abstention accuracy | Answer rate (answerable) | Unanswerable refused | Evidence not retrieved, refused | No clearance, refused |',
  '|---|---|---|---|---|---|---|',
  ...(
    [
      ['Calibrated (' + mode + ')', calibratedMetrics],
      ['Similarity rule >= 0.35', similarityRuleMetrics],
    ] as const
  ).map(
    ([name, m]) =>
      `| ${name} | ${fmt(m.accuracy)} | ${fmt(m.abstentionAccuracy)} | ${fmt(m.answerRate)} | ${m.abstainedUnanswerable} | ${m.abstainedNotRetrieved} | ${m.abstainedNoClearance} |`,
  ),
  '',
  `Calibration of the cross-validated probabilities: Brier score ${brierScore(cv, y).toFixed(3)}, expected calibration error ${expectedCalibrationError(cv, y).toFixed(3)}.`,
  '',
  '## Reliability',
  '',
  '| Predicted probability | Queries | Mean predicted | Observed answerable rate |',
  '|---|---|---|---|',
  ...bins.map(
    (b) =>
      `| ${b.low.toFixed(1)}-${b.high.toFixed(1)} | ${b.count} | ${b.meanPredicted.toFixed(3)} | ${b.observedRate.toFixed(3)} |`,
  ),
  '',
  '## Fitted model',
  '',
  `Written to \`packages/llm/data/abstention-model.json\` (fitted on all ${samples.length} samples). Weights in standardised units: ${featureNames.map((n, i) => `${n} ${fit.weights[i]!.toFixed(3)}`).join(', ')}; bias ${fit.bias.toFixed(3)}.`,
  '',
  'Limitation: the sample is small and from one synthetic corpus whose questions were written by its author; the threshold and weights should be refitted on real plant questions before relying on them.',
  '',
];
writeFileSync(join(REPO_ROOT, values.report), report.join('\n'));
// Machine-readable copy for docs/RESULTS.md, with the same provenance.
const jsonPath = join(
  REPO_ROOT,
  'reports',
  'eval',
  `abstention-${values.run}.json`,
);
writeFileSync(
  jsonPath,
  `${JSON.stringify({ context, run: values.run, mode, embeddingModel: saved.run.embeddingModel, samples: samples.length, calibrated: calibratedMetrics, similarityRule: similarityRuleMetrics, brier: brierScore(cv, y), ece: expectedCalibrationError(cv, y) }, null, 2)}\n`,
);
process.stdout.write(
  `${report.slice(11, 15).join('\n')}\nWrote ${values.report} and ${values.out}\n`,
);
