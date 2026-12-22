/**
 * Document verifier evaluation: each gold case pairs a corpus procedure with
 * one catalogue clause and says whether the procedure addresses it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { type LLMProvider } from '@kit/llm/providers';
import { findRequirement } from '@kit/quality/requirements';
import { type FindingStatus, verifyDocument } from '@kit/quality/verification';

import { percentile } from './answer-metrics';
import { type CorpusDocument } from './corpus';
import { type Interval, bootstrapMean } from './metrics';

export const VERIFIER_CASES_PATH = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../gold/verifier-cases.json',
);

const CaseSchema = z.object({
  id: z.string().regex(/^V\d+$/),
  document: z.string().min(1),
  clause: z.string().min(1),
  expected: z.enum(['addressed', 'partial', 'missing']),
});
export type VerifierCase = z.infer<typeof CaseSchema>;

export function loadVerifierCases(
  path = VERIFIER_CASES_PATH,
  corpus?: CorpusDocument[],
): VerifierCase[] {
  const cases = z
    .object({ cases: z.array(CaseSchema).min(1) })
    .parse(JSON.parse(readFileSync(path, 'utf8'))).cases;
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) problems.push(`${c.id} is used twice`);
    ids.add(c.id);
    if (!findRequirement(c.clause))
      problems.push(`${c.id}: clause ${c.clause} is not in the catalogue`);
    if (corpus && !corpus.some((d) => d.fileName === c.document))
      problems.push(`${c.id}: ${c.document} is not in the corpus`);
  }
  if (problems.length)
    throw new Error(`Invalid verifier cases:\n${problems.join('\n')}`);
  return cases;
}

export interface VerifierRecord {
  id: string;
  clause: string;
  document: string;
  expected: VerifierCase['expected'];
  status: FindingStatus;
  correct: boolean;
  repairRequested: boolean;
  llmCalls: number;
  latencyMs: number;
  quote: string | null;
}

export interface VerifierSummary {
  cases: number;
  accuracy: Interval;
  /** Accuracy over the cases that reached the model (the keyword screen did not decide them). */
  modelAccuracy: number;
  /** Cases per expected class. */
  byExpected: Record<VerifierCase['expected'], number>;
  /** Of the partial cases, the share reported partial. Read it with partialPrecision: a model that calls everything partial scores 1. */
  partialRecall: number;
  /** Of the cases reported partial, the share expected partial. */
  partialPrecision: number;
  /** Count of records per expected class and reported status. */
  confusion: Record<VerifierCase['expected'], Record<FindingStatus, number>>;
  /** Of the cases that are gaps, the share reported missing. */
  gapRecall: number;
  /** Of the cases reported missing, the share that are gaps. */
  gapPrecision: number;
  needsReviewRate: number;
  repairRate: number;
  decidedWithoutModel: number;
  latencyMsP50: number;
  latencyMsP95: number;
  latencyMsMax: number;
}

/** "addressed" accepts met or partial; "partial" and "missing" need that exact verdict. */
export const isCorrect = (
  expected: VerifierRecord['expected'],
  status: FindingStatus,
) =>
  expected === 'addressed'
    ? status === 'met' || status === 'partial'
    : status === expected;

const STATUSES: FindingStatus[] = ['met', 'partial', 'missing', 'needs-review'];

export function confusionMatrix(
  records: VerifierRecord[],
): VerifierSummary['confusion'] {
  const row = () =>
    Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<
      FindingStatus,
      number
    >;
  const matrix = { addressed: row(), partial: row(), missing: row() };
  for (const r of records) matrix[r.expected][r.status] += 1;
  return matrix;
}

export function summarizeVerifier(records: VerifierRecord[]): VerifierSummary {
  const gaps = records.filter((r) => r.expected === 'missing');
  const reportedMissing = records.filter((r) => r.status === 'missing');
  const rate = (n: number, d: number) => (d === 0 ? Number.NaN : n / d);
  // Latency of the cases that called the model; keyword-screen decisions take about 0 ms.
  const latencies = records
    .filter((r) => r.llmCalls > 0)
    .map((r) => r.latencyMs);
  return {
    cases: records.length,
    accuracy: bootstrapMean(records.map((r) => (r.correct ? 1 : 0))),
    modelAccuracy: rate(
      records.filter((r) => r.llmCalls > 0 && r.correct).length,
      records.filter((r) => r.llmCalls > 0).length,
    ),
    byExpected: {
      addressed: records.filter((r) => r.expected === 'addressed').length,
      partial: records.filter((r) => r.expected === 'partial').length,
      missing: records.filter((r) => r.expected === 'missing').length,
    },
    partialPrecision: rate(
      records.filter((r) => r.status === 'partial' && r.expected === 'partial')
        .length,
      records.filter((r) => r.status === 'partial').length,
    ),
    confusion: confusionMatrix(records),
    partialRecall: rate(
      records.filter((r) => r.expected === 'partial' && r.status === 'partial')
        .length,
      records.filter((r) => r.expected === 'partial').length,
    ),
    gapRecall: rate(
      gaps.filter((r) => r.status === 'missing').length,
      gaps.length,
    ),
    gapPrecision: rate(
      reportedMissing.filter((r) => r.expected === 'missing').length,
      reportedMissing.length,
    ),
    needsReviewRate: rate(
      records.filter((r) => r.status === 'needs-review').length,
      records.length,
    ),
    repairRate: rate(
      records.filter((r) => r.repairRequested).length,
      records.filter((r) => r.llmCalls > 0).length,
    ),
    decidedWithoutModel: records.filter((r) => r.llmCalls === 0).length,
    latencyMsP50: percentile(latencies, 0.5),
    latencyMsP95: percentile(latencies, 0.95),
    latencyMsMax: latencies.length ? Math.max(...latencies) : Number.NaN,
  };
}

export async function runVerifierEval(
  llm: LLMProvider,
  cases: VerifierCase[],
  corpus: CorpusDocument[],
  log: (line: string) => void = () => {},
): Promise<{ summary: VerifierSummary; records: VerifierRecord[] }> {
  const records: VerifierRecord[] = [];
  for (const c of cases) {
    const document = corpus.find((d) => d.fileName === c.document)!;
    const requirement = findRequirement(c.clause)!;
    const started = performance.now();
    const result = await verifyDocument(llm, document.body, [requirement]);
    const finding = result.findings[0]!;
    records.push({
      id: c.id,
      clause: c.clause,
      document: c.document,
      expected: c.expected,
      status: finding.status,
      correct: isCorrect(c.expected, finding.status),
      repairRequested: finding.repairRequested,
      llmCalls: result.llmCalls,
      latencyMs: performance.now() - started,
      quote: finding.quote,
    });
    log(`${c.id} ${c.clause} ${finding.status} (expected ${c.expected})`);
  }
  return { summary: summarizeVerifier(records), records };
}
