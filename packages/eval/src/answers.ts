/**
 * Answer evaluation for the language-model bake-off. Runs the chat route's
 * path for each gold question (hybrid search with reranking as the asker,
 * calibrated abstention, context selection, grounded prompt, streamed
 * answer) and scores abstention, citations and latency. Restricted questions
 * are also asked by a low-clearance user, who must get the abstention answer.
 * A PFMEA benchmark runs the shared generation code on fixed scenarios and
 * measures schema validity before and after the repair request.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { HybridSearch, type SearchResult } from '@kit/ingestion/hybrid-search';
import { type Reranker } from '@kit/ingestion/rerank';
import { type AbstentionModel, decideAbstention } from '@kit/llm/abstention';
import {
  ABSTENTION_MESSAGE,
  buildSystemPrompt,
  contextFor,
} from '@kit/llm/prompts';
import { type LLMProvider } from '@kit/llm/providers';
import { generatePfmeaRows } from '@kit/quality/pfmea-generation';

import {
  type AnswerRecord,
  type AnswerSummary,
  percentile,
  scoreAnswer,
  summarizeAnswers,
} from './answer-metrics';
import { type CorpusDocument, type Criticality, canRead } from './corpus';
import { type EvalFixture } from './fixture';
import { type GoldSet } from './gold';

/** Same retrieval settings as POST /api/chat. */
export const CHAT_SEARCH = { limit: 30, similarityThreshold: 0.15 } as const;
/** Characters of each answer kept in the run file for inspection. */
const MAX_STORED_ANSWER = 2_000;

export const PFMEA_SCENARIOS_PATH = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../gold/pfmea-scenarios.json',
);

const scenarioFileSchema = z.object({
  version: z.number().int().positive(),
  description: z.string(),
  scenarios: z
    .array(
      z.object({
        id: z.string().regex(/^P\d{2}$/),
        process: z.string().min(3),
        product: z.string().min(3),
        defects: z
          .array(
            z.object({
              description: z.string().min(3),
              severity: z.string().optional(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});
export type PfmeaScenario = z.infer<
  typeof scenarioFileSchema
>['scenarios'][number];

export function loadPfmeaScenarios(
  path: string = PFMEA_SCENARIOS_PATH,
): PfmeaScenario[] {
  return scenarioFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
    .scenarios;
}

export interface PfmeaRecord {
  id: string;
  rows: number;
  /** Rows the model returned on the first answer, valid or not (0 when it did not parse). */
  firstAnswerRows: number;
  firstPassValidRate: number;
  validAfterRepair: number;
  invalidAfterRepair: number;
  repairRequested: boolean;
  firstAnswerParsed: boolean;
  latencyMs: number;
  error?: string;
}

export interface PfmeaSummary {
  scenarios: number;
  failedScenarios: number;
  /** Row-weighted share of first-answer rows valid without any repair. */
  firstPassValidRate: number;
  /** Share of returned rows valid after deterministic repair and the repair request. */
  validAfterRepairRate: number;
  repairRequests: number;
  latencyMsP50: number;
  latencyMsP95: number;
}

export interface AnswerRun {
  label: string;
  model: string;
  provider: string;
  rerankModel?: string;
  questions: number;
  summary: AnswerSummary;
  records: AnswerRecord[];
  pfmea?: { summary: PfmeaSummary; records: PfmeaRecord[] };
}

export interface AnswerRunOptions {
  label: string;
  llm: LLMProvider;
  reranker: Reranker | null;
  abstentionModel: AbstentionModel | null;
  questionIds?: Set<string>;
  pfmeaScenarios?: PfmeaScenario[];
  log?: (message: string) => void;
}

/** Who asks each question, and whether a grounded answer is possible for them. */
export function askers(
  q: GoldSet['questions'][number],
): Array<{ asker: Criticality; expectAnswer: boolean }> {
  if (q.kind === 'unanswerable')
    return [{ asker: 'high', expectAnswer: false }];
  const askers: Array<{ asker: Criticality; expectAnswer: boolean }> = [
    { asker: q.minClearance, expectAnswer: true },
  ];
  if (q.minClearance !== 'low')
    askers.push({ asker: 'low', expectAnswer: canRead('low', q.minClearance) });
  return askers;
}

export function summarizePfmea(records: PfmeaRecord[]): PfmeaSummary {
  const ok = records.filter((r) => !r.error);
  const firstRows = ok.reduce((a, r) => a + r.firstAnswerRows, 0);
  const firstValid = ok.reduce(
    (a, r) => a + r.firstPassValidRate * r.firstAnswerRows,
    0,
  );
  const returned = ok.reduce(
    (a, r) => a + r.validAfterRepair + r.invalidAfterRepair,
    0,
  );
  const valid = ok.reduce((a, r) => a + r.validAfterRepair, 0);
  return {
    scenarios: records.length,
    failedScenarios: records.length - ok.length,
    firstPassValidRate: firstRows ? firstValid / firstRows : 0,
    validAfterRepairRate: returned ? valid / returned : 0,
    repairRequests: ok.filter((r) => r.repairRequested).length,
    latencyMsP50: percentile(
      ok.map((r) => r.latencyMs),
      0.5,
    ),
    latencyMsP95: percentile(
      ok.map((r) => r.latencyMs),
      0.95,
    ),
  };
}

export async function runAnswerEval(
  fx: EvalFixture,
  gold: GoldSet,
  options: AnswerRunOptions,
): Promise<AnswerRun> {
  const log = options.log ?? (() => undefined);
  const warn = (message: string, error: unknown) =>
    log(
      `${message}: ${error instanceof Error ? error.message : String(error)}`,
    );
  const docOf = (r: SearchResult): CorpusDocument => {
    const doc = fx.docByRowId.get(r.documentId);
    if (!doc)
      throw new Error(
        `Search returned a chunk of a document the evaluation did not create (${r.documentId})`,
      );
    return doc;
  };

  const questions = gold.questions.filter(
    (q) => !options.questionIds || options.questionIds.has(q.id),
  );
  const records: AnswerRecord[] = [];
  for (const q of questions) {
    for (const { asker, expectAnswer } of askers(q)) {
      const started = performance.now();
      const search = new HybridSearch(
        fx.users[asker],
        fx.provider,
        undefined,
        warn,
        options.reranker,
      );
      const raw = await search.search(q.question, undefined, CHAT_SEARCH);
      if (search.lastMode !== 'hybrid')
        throw new Error(
          'Hybrid search fell back to lexical mode; is the embedder running?',
        );
      if (options.reranker && !search.lastReranked)
        throw new Error('The reranker did not answer; is the service running?');
      const retrievalMs = performance.now() - started;

      const decision = decideAbstention(
        options.abstentionModel,
        raw,
        search.lastReranked,
        search.lastEmbeddingModelId,
      );
      const context = contextFor(q.question, raw);
      const passages = context.map((r) => ({
        docId: docOf(r).id,
        content: r.content,
      }));

      let answer = ABSTENTION_MESSAGE;
      let timeToFirstTokenMs: number | null = null;
      let outputTokens: number | null = null;
      if (decision.answer) {
        const { systemPrompt } = buildSystemPrompt({
          userQuery: q.question,
          searchResults: context,
          episodicMemory: { messages: [] },
          semanticFacts: [],
          passedGuard: true,
        });
        const llmStart = performance.now();
        answer = '';
        for await (const e of options.llm.chatStream([
          { role: 'system', content: systemPrompt },
          { role: 'user', content: q.question },
        ])) {
          if (e.type === 'delta') {
            timeToFirstTokenMs ??= performance.now() - llmStart;
            answer += e.text;
          } else {
            answer = e.response.content;
            outputTokens = e.response.outputTokens;
          }
        }
        timeToFirstTokenMs ??= performance.now() - llmStart;
      }
      const totalMs = performance.now() - started;
      records.push({
        id: q.id,
        kind: q.kind,
        asker,
        expectAnswer,
        gatePassed: decision.answer,
        ...scoreAnswer({ question: q, expectAnswer, answer, passages }),
        retrievalMs,
        timeToFirstTokenMs,
        firstTokenMs: retrievalMs + (timeToFirstTokenMs ?? 0),
        totalMs,
        outputTokens,
        answer: answer.slice(0, MAX_STORED_ANSWER),
      });
    }
    log(`${q.id} done (${records.length} answers)`);
  }

  let pfmea: AnswerRun['pfmea'];
  if (options.pfmeaScenarios?.length) {
    const pfmeaRecords: PfmeaRecord[] = [];
    for (const s of options.pfmeaScenarios) {
      const started = performance.now();
      try {
        const out = await generatePfmeaRows(options.llm, {
          process: s.process,
          product: s.product,
          defects: s.defects,
          referenceContext: '',
        });
        const r = out.result;
        pfmeaRecords.push({
          id: s.id,
          rows: r.rows.length,
          firstAnswerRows: out.firstAnswerRows,
          firstPassValidRate: r.firstPassValidRate,
          validAfterRepair: r.rows.length,
          invalidAfterRepair: r.invalid.length,
          repairRequested: out.repairRequested,
          firstAnswerParsed: out.firstAnswerParsed,
          latencyMs: performance.now() - started,
        });
      } catch (error) {
        pfmeaRecords.push({
          id: s.id,
          rows: 0,
          firstAnswerRows: 0,
          firstPassValidRate: 0,
          validAfterRepair: 0,
          invalidAfterRepair: 0,
          repairRequested: false,
          firstAnswerParsed: false,
          latencyMs: performance.now() - started,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      log(`PFMEA ${s.id} done`);
    }
    pfmea = { summary: summarizePfmea(pfmeaRecords), records: pfmeaRecords };
  }

  return {
    label: options.label,
    model: options.llm.model,
    provider: options.llm.name,
    rerankModel: options.reranker?.name,
    questions: questions.length,
    summary: summarizeAnswers(records),
    records,
    ...(pfmea ? { pfmea } : {}),
  };
}
