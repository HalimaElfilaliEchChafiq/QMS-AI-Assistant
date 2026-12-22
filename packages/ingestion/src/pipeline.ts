/**
 * Ingestion pipeline: text -> chunks -> embeddings (active registry model)
 * -> document_chunks, with a status on the document (finding N1), and the
 * worker that re-embeds every chunk when the embedding model changes.
 *
 * These functions need a service-role Supabase client: they write chunks for
 * any criticality level. Callers must check the user is an administrator.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { type Chunk } from './chunking';
import { chunkByClause } from './clause-chunking';
import {
  EMBEDDING_MODEL_COLUMNS,
  EmbeddingError,
  type EmbeddingModelRow,
  type EmbeddingProvider,
  createEmbeddingProviderForModel,
} from './embeddings';
import { getActiveEmbeddingModel } from './hybrid-search';

/** Splits a document; `title` feeds the breadcrumb of clause-aware chunks. */
export type Chunker = (text: string, context: { title: string }) => Chunk[];

/** Default chunker: one chunk per numbered clause (docs/adr/0007-clause-aware-chunking.md). */
export const defaultChunker: Chunker = (text, { title }) =>
  chunkByClause(text, { title });
export type ProviderFactory = (row: EmbeddingModelRow) => EmbeddingProvider;

/** Chunks re-embedded per round trip by the re-index worker. */
export const WRITE_BATCH_SIZE = 64;
/** How many times the worker re-scans for chunks written while it was running. */
export const MAX_COMPLETION_ATTEMPTS = 3;
/** A running job not updated for this long is treated as abandoned by a crashed worker. */
export const STALE_JOB_MS = 15 * 60_000;
const GENERIC_INGESTION_ERROR =
  'Indexing failed because of an unexpected error; see the server log.';
/** Longest error text stored on a document or job. */
const MAX_ERROR_LENGTH = 1000;

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  modelId: string;
}

export class IngestionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IngestionError';
  }
}

const toVector = (v: number[]) => `[${v.join(',')}]`;

/**
 * Text that is safe to store and show to administrators: our own messages
 * only. Anything else (for example a parser error quoting an upstream reply)
 * is replaced by a generic message.
 */
export function safeIngestionMessage(error: unknown): string {
  if (error instanceof IngestionError || error instanceof EmbeddingError)
    return error.message.slice(0, MAX_ERROR_LENGTH);
  return GENERIC_INGESTION_ERROR;
}

/**
 * Quotes a value for a PostgREST `or=(...)` filter. Model ids contain
 * characters such as '.', ':' and ',' that would otherwise break the filter.
 */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function setStatus(
  db: SupabaseClient,
  documentId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const { error } = await db
    .from('documents')
    .update(fields)
    .eq('id', documentId);
  if (error)
    throw new IngestionError(
      `Could not update document status: ${error.message}`,
    );
}

/**
 * Chunk, embed and store one document's text, replacing any previous chunks.
 * The document's ingestion_status moves processing -> indexed, or -> failed
 * with the error message, and the error is rethrown.
 */
export async function ingestDocumentText(
  db: SupabaseClient,
  documentId: string,
  text: string,
  options: { chunker?: Chunker; providerFactory?: ProviderFactory } = {},
): Promise<IngestResult> {
  const chunker = options.chunker ?? defaultChunker;
  const factory =
    options.providerFactory ??
    ((row: EmbeddingModelRow) => createEmbeddingProviderForModel(row));

  await setStatus(db, documentId, {
    ingestion_status: 'processing',
    ingestion_error: null,
  });
  try {
    const { data: doc, error: docError } = await db
      .from('documents')
      .select('title')
      .eq('id', documentId)
      .single();
    if (docError || !doc)
      throw new IngestionError(`Could not read document ${documentId}`);
    const chunks = chunker(text, { title: String(doc.title) });
    if (chunks.length === 0)
      throw new IngestionError('The document contains no extractable text.');

    const model = await getActiveEmbeddingModel(db);
    if (!model)
      throw new IngestionError('No active embedding model is registered.');
    const provider = factory(model);
    const vectors = await provider.embedDocuments(chunks.map((c) => c.content));

    // One transaction: the previous chunks are replaced only if every new chunk is stored.
    const payload = chunks.map((c, i) => ({
      content: c.content,
      chunk_index: c.index,
      metadata: c.metadata ?? {},
      embedding: toVector(vectors[i]!),
    }));
    const { error: replaceError } = await db.rpc('replace_document_chunks', {
      p_document_id: documentId,
      p_model_id: provider.modelId,
      p_chunks: payload,
    });
    if (replaceError)
      throw new IngestionError(
        `Could not store chunks: ${replaceError.message}`,
      );

    await setStatus(db, documentId, {
      ingestion_status: 'indexed',
      chunk_count: chunks.length,
      indexed_at: new Date().toISOString(),
    });
    return { documentId, chunkCount: chunks.length, modelId: provider.modelId };
  } catch (error) {
    await setStatus(db, documentId, {
      ingestion_status: 'failed',
      ingestion_error: safeIngestionMessage(error),
    });
    throw error;
  }
}

export interface ReindexProgress {
  jobId: number;
  targetModelId: string;
  done: number;
  total: number;
}

/**
 * Process the open re-index job, if any: re-embed every chunk that is not on
 * the target model, report progress, then activate the model.
 * Returns null when there is no open job.
 */
export async function runReindexJob(
  db: SupabaseClient,
  options: {
    providerFactory?: ProviderFactory;
    onProgress?: (p: ReindexProgress) => void;
  } = {},
): Promise<ReindexProgress | null> {
  const factory =
    options.providerFactory ??
    ((row: EmbeddingModelRow) => createEmbeddingProviderForModel(row));
  const now = () => new Date().toISOString();
  const check = (error: { message: string } | null, what: string) => {
    if (error) throw new IngestionError(`${what}: ${error.message}`);
  };

  // Claim the open job atomically: one UPDATE moves it to running, so two
  // workers never process the same job. A running job that has not reported
  // progress for STALE_JOB_MS is taken over (its worker crashed).
  const staleBefore = new Date(Date.now() - STALE_JOB_MS).toISOString();
  const { data: claimed, error: claimError } = await db
    .from('reindex_jobs')
    .update({ status: 'running', updated_at: now() })
    .or(`status.eq.queued,and(status.eq.running,updated_at.lt.${staleBefore})`)
    .select('id, target_model_id');
  check(claimError, 'Could not claim the re-index job');
  const job = (claimed ?? [])[0] as
    | { id: number; target_model_id: string }
    | undefined;
  if (!job) return null;
  const { id: jobId, target_model_id: targetModelId } = job;

  try {
    const { data: model, error: modelError } = await db
      .from('embedding_models')
      .select(EMBEDDING_MODEL_COLUMNS)
      .eq('id', targetModelId)
      .single();
    if (modelError || !model)
      throw new IngestionError(`Unknown target model ${targetModelId}`);
    const provider = factory(model as EmbeddingModelRow);

    const { count: total, error: countError } = await db
      .from('document_chunks')
      .select('id', { count: 'exact', head: true });
    check(countError, 'Could not count chunks');
    check(
      (
        await db
          .from('reindex_jobs')
          .update({ total_chunks: total ?? 0, updated_at: now() })
          .eq('id', jobId)
      ).error,
      'Could not update the job',
    );

    let done = 0;
    for (let attempt = 1; ; attempt++) {
      for (;;) {
        const { data: batch, error } = await db
          .from('document_chunks')
          .select('id, content')
          .not('embedding', 'is', null)
          .or(
            `embedding_model_id.is.null,embedding_model_id.neq.${quoteFilterValue(targetModelId)}`,
          )
          .limit(WRITE_BATCH_SIZE);
        check(error, 'Could not read chunks');
        const rows = (batch ?? []) as Array<{ id: string; content: string }>;
        if (rows.length === 0) break;

        const vectors = await provider.embedDocuments(
          rows.map((r) => r.content),
        );
        for (const [k, row] of rows.entries()) {
          const { error: updateError } = await db
            .from('document_chunks')
            .update({
              embedding: toVector(vectors[k]!),
              embedding_model_id: targetModelId,
            })
            .eq('id', row.id);
          check(updateError, `Could not update chunk ${row.id}`);
        }
        done += rows.length;
        check(
          (
            await db
              .from('reindex_jobs')
              .update({ done_chunks: done, updated_at: now() })
              .eq('id', jobId)
          ).error,
          'Could not update the job',
        );
        options.onProgress?.({
          jobId,
          targetModelId,
          done,
          total: total ?? done,
        });
      }

      // Activation checks, under a lock, that no chunk uses another model. A
      // document indexed while the worker ran makes it fail with 55000; scan again.
      const { error: completeError } = await db.rpc('complete_reindex_job', {
        job_id: jobId,
      });
      if (!completeError) break;
      if (
        completeError.code !== '55000' ||
        attempt >= MAX_COMPLETION_ATTEMPTS
      ) {
        throw new IngestionError(
          `Could not activate ${targetModelId}: ${completeError.message}`,
        );
      }
    }
    return { jobId, targetModelId, done, total: total ?? done };
  } catch (error) {
    const { error: failError } = await db
      .from('reindex_jobs')
      .update({
        status: 'failed',
        error: safeIngestionMessage(error),
        updated_at: now(),
      })
      .eq('id', jobId);
    if (failError)
      throw new IngestionError(
        `Re-index failed and the job status could not be saved: ${failError.message}`,
      );
    throw error;
  }
}
