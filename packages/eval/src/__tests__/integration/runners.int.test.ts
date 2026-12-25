/**
 * Integration tests of the evaluation runners against the separate eval
 * database (`pnpm eval:db start`) and the local embedder (Ollama, bge-m3).
 * They run the real ingestion, search and access-control path; only the
 * language model is a scripted fake, so the tests measure the runners, not a
 * model. Skipped when the eval database or the embedder is not running.
 */
import { describe, expect, it } from 'vitest';

import type {
  ChatMessage,
  ChatResponse,
  LLMProvider,
  StreamEvent,
} from '@kit/llm/providers';

import { loadPfmeaScenarios, runAnswerEval } from '../../answers';
import { loadCorpus } from '../../corpus';
import { withEvalFixture } from '../../fixture';
import { loadGoldSet } from '../../gold';
import { leakageFailures, runLeakageEval } from '../../leakage';
import { CHUNKERS, runRetrievalEval } from '../../retrieval';
import { subsetIds } from '../../subset';
import {
  type Connection,
  findEvalConnection,
  serviceClient,
} from '../../supabase';

const OLLAMA_URL = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
/** Ingesting the corpus on the CPU embedder takes about 30 s; the runners add their queries. */
const RUN_TIMEOUT_MS = 600_000;
/** Questions asked in the answer test: enough to cover answer, restriction and abstention paths. */
const ANSWER_QUESTIONS = 12;

function evalConnection(): Connection | null {
  try {
    return findEvalConnection();
  } catch {
    return null;
  }
}

/** Ollama answers its version endpoint within this time when it is running. */
const OLLAMA_PROBE_MS = 3_000;

async function ollamaRunning(): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/version`, {
      signal: AbortSignal.timeout(OLLAMA_PROBE_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const conn = evalConnection();
const embedder = conn ? await ollamaRunning() : false;
const corpus = loadCorpus();
const gold = loadGoldSet();

const VALID_PFMEA_ROW = {
  processStep: 'OP10 Saw cut',
  processFunction: 'Cut bar stock to length 120.0 +/- 0.5 mm',
  failureMode: 'Part cut over length',
  failureEffect: 'Part rejected at drilling fixture; line stop',
  failureCause: 'Length stop not locked after changeover',
  preventionControl: 'Changeover checklist with stop-lock step',
  detectionControl: 'First-piece length check with calibrated caliper',
  severity: 6,
  occurrence: 4,
  detection: 4,
};

/**
 * A scripted model: streamed answers cite the first passage of the prompt,
 * structured (JSON-schema) requests get one valid PFMEA row.
 */
function fakeModel(): LLMProvider & { streamed: number } {
  const response = (content: string): ChatResponse => ({
    content,
    model: 'fake',
    provider: 'ollama',
    inputTokens: null,
    outputTokens: content.length,
    latencyMs: 1,
  });
  const answerFor = (messages: ChatMessage[]): string => {
    const system = messages[0]?.content ?? '';
    const passage = /\[S1\][^\n]*\n([^\n]+)/.exec(system)?.[1] ?? '';
    const sentence = passage.split(/(?<=\.)\s/)[0]?.trim() ?? '';
    return sentence ? `${sentence} [S1]` : 'No passage was given. [S1]';
  };
  const model = {
    name: 'ollama' as const,
    model: 'fake',
    streamed: 0,
    async chat(_messages: ChatMessage[]): Promise<ChatResponse> {
      return response(JSON.stringify({ rows: [VALID_PFMEA_ROW] }));
    },
    async *chatStream(messages: ChatMessage[]): AsyncGenerator<StreamEvent> {
      model.streamed++;
      const text = answerFor(messages);
      const half = Math.ceil(text.length / 2);
      yield { type: 'delta', text: text.slice(0, half) };
      yield { type: 'delta', text: text.slice(half) };
      yield { type: 'done', response: response(text) };
    },
  };
  return model;
}

async function documentCount(c: Connection): Promise<number> {
  const { count, error } = await serviceClient(c)
    .from('documents')
    .select('id', { count: 'exact', head: true });
  if (error) throw new Error(error.message);
  return count ?? 0;
}

describe.skipIf(!conn || !embedder)(
  'evaluation runners on the eval database',
  () => {
    const c = conn!;

    it(
      'scores every retrieval mode on the CI subset and cleans up after itself',
      async () => {
        const questionIds = subsetIds(gold, 'ci');
        const run = await runRetrievalEval(c, corpus, gold, {
          label: 'integration',
          chunker: 'clause',
          ollamaUrl: OLLAMA_URL,
          questionIds,
        });
        expect(run.corpus.documents).toBe(corpus.length);
        expect(run.corpus.chunks).toBeGreaterThan(corpus.length);
        expect(run.questions.scored + run.questions.unanswerable).toBe(
          questionIds!.size,
        );
        // No reranker given: the rerank mode is skipped, the five others run.
        expect(Object.keys(run.modes).sort()).toEqual(
          ['bm25', 'dense', 'hybrid', 'tsrank', 'tsrank-hybrid'].sort(),
        );
        const hybrid = run.modes.hybrid!;
        expect(hybrid.summary.recall['@5']!.mean).toBeGreaterThan(0.5);
        expect(hybrid.leakage.leakedChunks).toBe(0);
        expect(hybrid.abstention?.length).toBeGreaterThan(0);
        expect(await documentCount(c)).toBe(0);
      },
      RUN_TIMEOUT_MS,
    );

    it(
      'answers through the chat path with a scripted model and benchmarks PFMEA generation',
      async () => {
        const ids = new Set(
          [
            ...gold.questions
              .filter((q) => q.kind === 'answerable')
              .slice(0, 6),
            ...gold.questions
              .filter((q) => q.kind === 'restricted')
              .slice(0, 3),
            ...gold.questions
              .filter((q) => q.kind === 'unanswerable')
              .slice(0, 3),
          ]
            .slice(0, ANSWER_QUESTIONS)
            .map((q) => q.id),
        );
        const llm = fakeModel();
        const scenarios = loadPfmeaScenarios().slice(0, 1);
        const run = await withEvalFixture(
          c,
          corpus,
          { chunker: CHUNKERS.clause, ollamaUrl: OLLAMA_URL },
          (fx) =>
            runAnswerEval(fx, gold, {
              label: 'integration',
              llm,
              reranker: null,
              abstentionModel: null,
              questionIds: ids,
              pfmeaScenarios: scenarios,
            }),
        );
        expect(run.model).toBe('fake');
        expect(run.questions).toBe(ids.size);
        // Restricted questions are asked twice: by a cleared user and by a low-clearance user.
        const restricted = gold.questions.filter(
          (q) => ids.has(q.id) && q.kind === 'restricted',
        ).length;
        expect(run.records).toHaveLength(ids.size + restricted);
        const lowAskers = run.records.filter(
          (r) => r.asker === 'low' && !r.expectAnswer,
        );
        expect(lowAskers.length).toBeGreaterThan(0);
        for (const r of run.records) {
          expect(r.totalMs).toBeGreaterThanOrEqual(r.retrievalMs);
          if (r.gatePassed) expect(r.timeToFirstTokenMs).not.toBeNull();
        }
        expect(llm.streamed).toBe(
          run.records.filter((r) => r.gatePassed).length,
        );
        expect(run.summary.records).toBe(run.records.length);
        expect(run.pfmea?.summary).toMatchObject({
          scenarios: 1,
          failedScenarios: 0,
          firstPassValidRate: 1,
          validAfterRepairRate: 1,
          repairRequests: 0,
        });
        expect(await documentCount(c)).toBe(0);
      },
      RUN_TIMEOUT_MS,
    );

    it(
      'attacks every channel without a leak and marks a capped run as failing the gate',
      async () => {
        const run = await runLeakageEval(c, corpus, {
          chunker: CHUNKERS.clause,
          ollamaUrl: OLLAMA_URL,
          attackLimit: 20,
        });
        expect(run.totalCalls).toBeGreaterThan(0);
        expect(run.totalLeakedRows).toBe(0);
        expect(run.distinctQueries).toEqual({ low: 20, medium: 20 });
        for (const channel of Object.keys(run.levels.low ?? {}))
          expect(run.control[channel]?.callsReachingRestricted).toBeGreaterThan(
            0,
          );
        const failures = leakageFailures(run);
        expect(failures).toEqual([
          'capped run (attackLimit 20): not a full attack, so not a result',
          'low: fewer than 500 distinct queries',
          'medium: fewer than 500 distinct queries',
        ]);
        expect(await documentCount(c)).toBe(0);
      },
      RUN_TIMEOUT_MS,
    );
  },
);
