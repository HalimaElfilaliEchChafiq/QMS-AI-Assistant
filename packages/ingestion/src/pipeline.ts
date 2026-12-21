/**
 * Ingestion pipeline: text -> chunks -> embeddings (active registry model)
 * -> document_chunks, with a status on the document (finding N1), and the
 * worker that re-embeds every chunk when the embedding model changes.
 *
 * These functions need a service-role Supabase client: they write chunks for
 * any criticality level. Callers must check the user is an administrator.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { type Chunk, chunkText } from './chunking';
import { type EmbeddingModelRow, type EmbeddingProvider, createEmbeddingProviderForModel } from './embeddings';
import { getActiveEmbeddingModel } from './hybrid-search';

export type Chunker = (text: string) => Chunk[];
export type ProviderFactory = (row: EmbeddingModelRow) => EmbeddingProvider;

/** Chunks written per insert or update round trip. */
export const WRITE_BATCH_SIZE = 64;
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
 * Quotes a value for a PostgREST `or=(...)` filter. Model ids contain
 * characters such as '.', ':' and ',' that would otherwise break the filter.
 */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function setStatus(db: SupabaseClient, documentId: string, fields: Record<string, unknown>): Promise<void> {
  const { error } = await db.from('documents').update(fields).eq('id', documentId);
  if (error) throw new IngestionError(`Could not update document status: ${error.message}`);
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
  const chunker = options.chunker ?? ((t: string) => chunkText(t));
  const factory = options.providerFactory ?? ((row: EmbeddingModelRow) => createEmbeddingProviderForModel(row));

  await setStatus(db, documentId, { ingestion_status: 'processing', ingestion_error: null });
  try {
    const chunks = chunker(text);
    if (chunks.length === 0) throw new IngestionError('The document contains no extractable text.');

    const model = await getActiveEmbeddingModel(db);
    if (!model) throw new IngestionError('No active embedding model is registered.');
    const provider = factory(model);
    const vectors = await provider.embedBatch(chunks.map((c) => c.content));

    const { error: deleteError } = await db.from('document_chunks').delete().eq('document_id', documentId);
    if (deleteError) throw new IngestionError(`Could not remove previous chunks: ${deleteError.message}`);

    for (let i = 0; i < chunks.length; i += WRITE_BATCH_SIZE) {
      const rows = chunks.slice(i, i + WRITE_BATCH_SIZE).map((c, j) => ({
        document_id: documentId,
        content: c.content,
        chunk_index: c.index,
        metadata: c.metadata ?? {},
        embedding: toVector(vectors[i + j]!),
        embedding_model_id: provider.modelId,
      }));
      const { error } = await db.from('document_chunks').insert(rows);
      if (error) throw new IngestionError(`Could not store chunks: ${error.message}`);
    }

    await setStatus(db, documentId, {
      ingestion_status: 'indexed',
      chunk_count: chunks.length,
      indexed_at: new Date().toISOString(),
    });
    return { documentId, chunkCount: chunks.length, modelId: provider.modelId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await setStatus(db, documentId, { ingestion_status: 'failed', ingestion_error: message.slice(0, MAX_ERROR_LENGTH) });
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
  options: { providerFactory?: ProviderFactory; onProgress?: (p: ReindexProgress) => void } = {},
): Promise<ReindexProgress | null> {
  const factory = options.providerFactory ?? ((row: EmbeddingModelRow) => createEmbeddingProviderForModel(row));

  const { data: job, error: jobError } = await db
    .from('reindex_jobs')
    .select('id, target_model_id')
    .in('status', ['queued', 'running'])
    .maybeSingle();
  if (jobError) throw new IngestionError(`Could not read re-index jobs: ${jobError.message}`);
  if (!job) return null;
  const { id: jobId, target_model_id: targetModelId } = job as { id: number; target_model_id: string };

  const { data: model, error: modelError } = await db
    .from('embedding_models')
    .select('id, provider, model, dimension')
    .eq('id', targetModelId)
    .single();
  if (modelError || !model) throw new IngestionError(`Unknown target model ${targetModelId}`);

  const fail = async (message: string) => {
    await db.from('reindex_jobs').update({ status: 'failed', error: message.slice(0, MAX_ERROR_LENGTH), updated_at: new Date().toISOString() }).eq('id', jobId);
  };

  try {
    const provider = factory(model as EmbeddingModelRow);
    const { count: total } = await db.from('document_chunks').select('id', { count: 'exact', head: true });
    await db.from('reindex_jobs').update({ status: 'running', total_chunks: total ?? 0, updated_at: new Date().toISOString() }).eq('id', jobId);

    let done = 0;
    for (;;) {
      const { data: batch, error } = await db
        .from('document_chunks')
        .select('id, content')
        .or(`embedding_model_id.is.null,embedding_model_id.neq.${quoteFilterValue(targetModelId)}`)
        .limit(WRITE_BATCH_SIZE);
      if (error) throw new IngestionError(`Could not read chunks: ${error.message}`);
      const rows = (batch ?? []) as Array<{ id: string; content: string }>;
      if (rows.length === 0) break;

      const vectors = await provider.embedBatch(rows.map((r) => r.content));
      for (const [k, row] of rows.entries()) {
        const { error: updateError } = await db
          .from('document_chunks')
          .update({ embedding: toVector(vectors[k]!), embedding_model_id: targetModelId })
          .eq('id', row.id);
        if (updateError) throw new IngestionError(`Could not update chunk ${row.id}: ${updateError.message}`);
      }
      done += rows.length;
      await db.from('reindex_jobs').update({ done_chunks: done, updated_at: new Date().toISOString() }).eq('id', jobId);
      options.onProgress?.({ jobId, targetModelId, done, total: total ?? done });
    }

    const { error: completeError } = await db.rpc('complete_reindex_job', { job_id: jobId });
    if (completeError) throw new IngestionError(`Could not activate ${targetModelId}: ${completeError.message}`);
    return { jobId, targetModelId, done, total: total ?? done };
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
    throw error;
  }
}
