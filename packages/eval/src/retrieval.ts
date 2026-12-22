/**
 * Retrieval evaluation run: ingest the demo corpus into an empty local
 * database through the production pipeline, ask every gold question as a
 * user whose clearance matches the question, and score the ranked chunks of
 * each mode: hybrid (dense + BM25, the application path), dense-only,
 * BM25-only and the legacy ts_rank_cd full-text ranking (baseline). Every gold question is also
 * asked by a low-clearance user to measure criticality leakage. All rows and
 * users created here are removed at the end, even on failure.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { type Chunk, chunkText } from '@kit/ingestion/chunking';
import { chunkByClause } from '@kit/ingestion/clause-chunking';
import { type EmbeddingProvider, createEmbeddingProviderForModel } from '@kit/ingestion/embeddings';
import { HybridSearch, getActiveEmbeddingModel } from '@kit/ingestion/hybrid-search';
import { ingestDocumentText } from '@kit/ingestion/pipeline';
import { FEATURE_TOP_K, type RetrievalSignal } from '@kit/llm/abstention';
import { type Reranker } from '@kit/ingestion/rerank';

import { CRITICALITY_ORDER, type CorpusDocument, type Criticality, canRead } from './corpus';
import { type GoldQuestion, type GoldSet } from './gold';
import {
  type QuestionOutcome,
  type RetrievalSummary,
  type RetrievedChunk,
  firstRelevantRank,
  isRelevantDocument,
  summarize,
} from './metrics';
import { type Connection, assertEmptyDocuments, createEvalUser, serviceClient } from './supabase';

export const MODES = ['rerank', 'hybrid', 'dense', 'bm25', 'tsrank'] as const;
export type Mode = (typeof MODES)[number];

/** Results requested per question and mode. */
export const TOP_K = 10;

export type ChunkerName = 'paragraph' | 'clause';
/** Chunkers under evaluation; each receives the document text and title. */
export const CHUNKERS: Record<ChunkerName, (text: string, title: string) => Chunk[]> = {
  paragraph: (text) => chunkText(text),
  clause: (text, title) => chunkByClause(text, { title }),
};

export interface RetrievalRunOptions {
  label: string;
  note?: string;
  chunker: ChunkerName;
  ollamaUrl: string;
  /** Cross-encoder for the `rerank` mode (hybrid first stage); the mode is skipped without one. */
  reranker?: Reranker;
  /** Optional subset of question ids (CI subset). */
  questionIds?: Set<string>;
  log?: (message: string) => void;
}

interface Ranked extends RetrievedChunk {
  criticality: Criticality;
  score: number;
  /** First-stage and reranker scores (hybrid and rerank modes only). */
  signal?: RetrievalSignal;
}

/**
 * One query of the abstention data set: the retrieval signals and whether a
 * grounded answer was possible (evidence in the top ABSTENTION_TOP_K for a
 * user allowed to read it). Unanswerable questions, and questions asked by a
 * user without clearance for the evidence, are labelled 0.
 */
export interface AbstentionSample {
  id: string;
  kind: GoldQuestion['kind'];
  asker: Criticality;
  label: 0 | 1;
  signals: RetrievalSignal[];
}

/** A grounded answer needs the evidence among the top passages, the same ones the features see. */
export const ABSTENTION_TOP_K = FEATURE_TOP_K;

export interface ModeResult {
  summary: RetrievalSummary;
  bySubset: Record<string, RetrievalSummary>;
  latencyMs: { p50: number; p95: number };
  leakage: { queries: number; leakedQueries: number; leakedChunks: number };
  /** Highest score returned for unanswerable questions (input to abstention calibration). */
  unanswerableTopScores: number[];
  outcomes: Array<QuestionOutcome & { mode: Mode }>;
  /** Hybrid and rerank modes: inputs for abstention calibration. */
  abstention?: AbstentionSample[];
}

export interface RetrievalRun {
  label: string;
  /** What distinguishes this run (configuration change being measured). */
  note?: string;
  chunker: ChunkerName;
  embeddingModel: string;
  rerankModel?: string;
  corpus: { documents: number; chunks: number; ingestSeconds: number };
  questions: { scored: number; unanswerable: number; unreachable: string[] };
  /** Modes measured in this run (older runs predate some modes). */
  modes: Partial<Record<Mode, ModeResult>>;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
}

/** Ranked results of one mode for one query, as the given user. */
async function retrieve(
  mode: Mode,
  client: SupabaseClient,
  provider: EmbeddingProvider,
  query: string,
  docById: Map<string, CorpusDocument>,
  reranker?: Reranker,
): Promise<Ranked[]> {
  type Row = { document_id: string; content: string; score: number; signal?: RetrievalSignal };
  let rows: Row[];
  if (mode === 'hybrid' || mode === 'rerank') {
    const warn = (message: string, error: unknown) => process.stderr.write(`${message}: ${error instanceof Error ? error.message : String(error)}\n`);
    const search = new HybridSearch(client, provider, undefined, warn, mode === 'rerank' ? reranker : null);
    const hits = await search.search(query, undefined, { limit: TOP_K });
    if (search.lastMode !== 'hybrid') throw new Error('Hybrid search fell back to lexical mode; is the embedder running?');
    if (mode === 'rerank' && !search.lastReranked) throw new Error('The reranker did not answer; is the service running?');
    rows = hits.map((h) => ({
      document_id: h.documentId,
      content: h.content,
      score: h.rerankScore ?? h.combinedScore,
      signal: { similarity: h.similarity, fulltextRank: h.fulltextRank, rerankScore: h.rerankScore },
    }));
  } else if (mode === 'dense') {
    const vector = await provider.embedQuery(query);
    const { data, error } = await client.rpc('search_chunks_vector', {
      query_embedding: `[${vector.join(',')}]`,
      query_model_id: provider.modelId,
      match_count: TOP_K,
      similarity_threshold: 0,
    });
    if (error) throw new Error(`Dense search failed: ${error.message}`);
    rows = ((data ?? []) as Array<{ document_id: string; content: string; similarity: number }>).map((r) => ({ ...r, score: r.similarity }));
  } else if (mode === 'bm25') {
    const { data, error } = await client.rpc('search_chunks_bm25', { search_query: query, match_count: TOP_K });
    if (error) throw new Error(`BM25 search failed: ${error.message}`);
    rows = (data ?? []) as Array<{ document_id: string; content: string; score: number }>;
  } else {
    const { data, error } = await client.rpc('search_chunks_fulltext', { search_query: query, match_count: TOP_K });
    if (error) throw new Error(`Full-text search failed: ${error.message}`);
    rows = ((data ?? []) as Array<{ document_id: string; content: string; rank: number }>).map((r) => ({ ...r, score: r.rank }));
  }
  return rows.map((r) => {
    const doc = docById.get(r.document_id);
    if (!doc) throw new Error(`Search returned a chunk of a document the evaluation did not create (${r.document_id})`);
    return { docId: doc.id, content: r.content, criticality: doc.criticality, score: r.score, signal: r.signal };
  });
}

export async function runRetrievalEval(
  conn: Connection,
  corpus: CorpusDocument[],
  gold: GoldSet,
  options: RetrievalRunOptions,
): Promise<RetrievalRun> {
  const log = options.log ?? (() => undefined);
  const admin = serviceClient(conn);
  await assertEmptyDocuments(admin);

  const model = await getActiveEmbeddingModel(admin);
  if (!model) throw new Error('No active embedding model is registered.');
  const provider = createEmbeddingProviderForModel(model, { OLLAMA_BASE_URL: options.ollamaUrl });

  const runId = `${Date.now()}`;
  const createdDocs: string[] = [];
  const createdUsers: string[] = [];
  try {
    // 1. Ingest the corpus through the production pipeline.
    const docByRowId = new Map<string, CorpusDocument>();
    const ingestStart = performance.now();
    let chunkTotal = 0;
    for (const doc of corpus) {
      const { data, error } = await admin
        .from('documents')
        .insert({
          title: `${doc.id} ${doc.title}`,
          file_path: `eval/${runId}/${doc.fileName}`,
          criticality: doc.criticality,
          doc_type: doc.doc_type,
          language: 'en',
          site: doc.site,
          version: doc.version,
          owner: doc.owner,
          source: 'manual',
        })
        .select('id')
        .single();
      if (error) throw new Error(`Could not create document ${doc.id}: ${error.message}`);
      const rowId = data.id as string;
      createdDocs.push(rowId);
      docByRowId.set(rowId, doc);
      const result = await ingestDocumentText(admin, rowId, `${doc.title}\n\n${doc.body}`, {
        chunker: (text) => CHUNKERS[options.chunker](text, `${doc.id} ${doc.title}`),
        providerFactory: () => provider,
      });
      chunkTotal += result.chunkCount;
    }
    const ingestSeconds = (performance.now() - ingestStart) / 1000;
    log(`Ingested ${corpus.length} documents, ${chunkTotal} chunks in ${ingestSeconds.toFixed(1)} s`);

    // Evidence that no stored chunk contains verbatim cannot be retrieved by any mode.
    const { data: stored, error: storedError } = await admin.from('document_chunks').select('document_id, content').in('document_id', createdDocs);
    if (storedError) throw new Error(`Could not read stored chunks: ${storedError.message}`);
    const storedChunks = ((stored ?? []) as Array<{ document_id: string; content: string }>).map((c) => ({
      docId: docByRowId.get(c.document_id)!.id,
      content: c.content,
    }));

    // 2. One user per clearance level.
    const users = {} as Record<Criticality, SupabaseClient>;
    for (const level of CRITICALITY_ORDER) {
      const user = await createEvalUser(conn, admin, `eval-${level}-${runId}@example.test`, level);
      createdUsers.push(user.id);
      users[level] = user.client;
    }

    const questions = gold.questions.filter((q) => !options.questionIds || options.questionIds.has(q.id));
    const scored = questions.filter((q) => q.kind !== 'unanswerable');
    const unreachable = scored.filter((q) => firstRelevantRank(q, storedChunks) === null).map((q) => q.id);

    const modes: Partial<Record<Mode, ModeResult>> = {};
    for (const mode of MODES) {
      if (mode === 'rerank' && !options.reranker) continue;
      const outcomes: ModeResult['outcomes'] = [];
      const latencies: number[] = [];
      const unanswerableTopScores: number[] = [];
      const leakage = { queries: 0, leakedQueries: 0, leakedChunks: 0 };
      const samples: AbstentionSample[] = [];
      const record = (q: GoldQuestion, asker: Criticality, ranked: Ranked[], label: 0 | 1) => {
        if (mode === 'hybrid' || mode === 'rerank') {
          samples.push({ id: q.id, kind: q.kind, asker, label, signals: ranked.slice(0, ABSTENTION_TOP_K).map((r) => r.signal!) });
        }
      };

      for (const q of questions) {
        const asked = async (clearance: Criticality) => {
          const start = performance.now();
          const ranked = await retrieve(mode, users[clearance], provider, q.question, docByRowId, options.reranker);
          latencies.push(performance.now() - start);
          return ranked;
        };

        if (q.kind === 'unanswerable') {
          const ranked = await asked('high');
          unanswerableTopScores.push(ranked[0]?.score ?? 0);
          record(q, 'high', ranked, 0);
        } else {
          const ranked = await asked(q.minClearance);
          const rank = firstRelevantRank(q, ranked);
          outcomes.push({ id: q.id, mode, rank, docRank: firstRelevantRank(q, ranked, isRelevantDocument) });
          record(q, q.minClearance, ranked, rank !== null && rank <= ABSTENTION_TOP_K ? 1 : 0);
        }

        // Leakage: the same question from a low-clearance user must never return a medium/high chunk.
        const lowRanked = await asked('low');
        // A low-clearance user cannot get a grounded answer to a question whose evidence is above low.
        if (q.kind !== 'unanswerable' && q.minClearance !== 'low') record(q, 'low', lowRanked, 0);
        const leaked = lowRanked.filter((r) => !canRead('low', r.criticality)).length;
        leakage.queries++;
        if (leaked > 0) leakage.leakedQueries++;
        leakage.leakedChunks += leaked;
      }

      const byKind = (kind: GoldQuestion['kind']) => {
        const ids = new Set(scored.filter((q) => q.kind === kind).map((q) => q.id));
        return summarize(outcomes.filter((o) => ids.has(o.id)));
      };
      modes[mode] = {
        summary: summarize(outcomes),
        bySubset: { answerable: byKind('answerable'), restricted: byKind('restricted') },
        latencyMs: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
        leakage,
        unanswerableTopScores,
        outcomes,
        ...(samples.length ? { abstention: samples } : {}),
      };
      const result = modes[mode]!;
      log(`${mode}: recall@5 ${result.summary.recall['@5']!.mean.toFixed(3)}, MRR@10 ${result.summary.mrr.mean.toFixed(3)}, leaked queries ${leakage.leakedQueries}/${leakage.queries}`);
    }

    return {
      label: options.label,
      note: options.note,
      chunker: options.chunker,
      embeddingModel: model.id,
      rerankModel: options.reranker?.name,
      corpus: { documents: corpus.length, chunks: chunkTotal, ingestSeconds },
      questions: { scored: scored.length, unanswerable: questions.length - scored.length, unreachable },
      modes,
    };
  } finally {
    if (createdDocs.length) {
      const { error } = await admin.from('documents').delete().in('id', createdDocs);
      if (error) log(`Cleanup failed for documents: ${error.message}`);
    }
    for (const id of createdUsers) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) log(`Cleanup failed for user ${id}: ${error.message}`);
    }
  }
}
