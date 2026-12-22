/**
 * End-to-end ingestion and retrieval against the local Supabase stack:
 * real SQL, real row-level security, a deterministic fake embedder.
 *
 * Covers finding N1 (uploaded documents never became searchable), A.1.3 (a
 * query is only compared with vectors of its own model) and the criticality
 * filter on every retrieval path.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  EmbeddingError,
  type EmbeddingModelRow,
  type EmbeddingProvider,
} from '../../embeddings';
import { HybridSearch } from '../../hybrid-search';
import { ingestDocumentText, runReindexJob } from '../../pipeline';
import {
  type LocalSupabase,
  assertDisposableDatabase,
  createUserClient,
  localSupabase,
  serviceClient,
} from './local-supabase';

const DIM = 1024;
const DEFAULT_MODEL = 'ollama/bge-m3';
/** The alternative model has another dimension, so the re-index test also covers a change of dimension. */
const ALT_DIM = 768;
const ALT_MODEL = `test/hash-embed-${randomUUID().slice(0, 8)}:0.6b`;

/** Bag-of-words hashing embedder: texts sharing words get similar vectors. */
function hashEmbedder(modelId: string, dim = DIM): EmbeddingProvider {
  const embed = (text: string) => {
    const v = new Array<number>(dim).fill(0);
    for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      const h = createHash('sha256').update(word).digest();
      v[h.readUInt16BE(0) % dim]! += 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  };
  return {
    modelId,
    dimension: dim,
    embedQuery: async (t) => embed(t),
    embedDocuments: async (ts) => ts.map(embed),
  };
}
const factory = (row: EmbeddingModelRow) => hashEmbedder(row.id, row.dimension);

const conn: LocalSupabase | null = localSupabase();
const run = `${Date.now()}`;

describe.skipIf(!conn)(
  'ingestion pipeline and retrieval (local Supabase)',
  () => {
    let admin: SupabaseClient;
    let lowUser: { id: string; client: SupabaseClient };
    let highUser: { id: string; client: SupabaseClient };
    const docIds: string[] = [];
    const userIds: string[] = [];

    async function createDocument(
      title: string,
      criticality: 'low' | 'high',
    ): Promise<string> {
      const { data, error } = await admin
        .from('documents')
        .insert({
          title,
          file_path: `test/${run}/${title}.txt`,
          criticality,
          language: 'en',
          doc_type: 'procedure',
        })
        .select('id')
        .single();
      if (error) throw error;
      docIds.push(data.id as string);
      return data.id as string;
    }

    beforeAll(async () => {
      admin = serviceClient(conn!);
      await assertDisposableDatabase(admin);
      lowUser = await createUserClient(
        conn!,
        admin,
        `low-${run}@example.test`,
        { role: 'user', criticality: 'low' },
      );
      highUser = await createUserClient(
        conn!,
        admin,
        `high-${run}@example.test`,
        { role: 'user', criticality: 'high' },
      );
      userIds.push(lowUser.id, highUser.id);
    });

    afterAll(async () => {
      if (!admin) return;
      if (docIds.length)
        await admin.from('documents').delete().in('id', docIds);
      for (const id of userIds) await admin.auth.admin.deleteUser(id);
      await admin
        .from('reindex_jobs')
        .delete()
        .eq('target_model_id', ALT_MODEL);
      const { data: active } = await admin
        .from('embedding_models')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();
      if (active?.id === ALT_MODEL) {
        await admin
          .from('embedding_models')
          .update({ is_active: false })
          .eq('id', ALT_MODEL);
        await admin
          .from('embedding_models')
          .update({ is_active: true })
          .eq('id', DEFAULT_MODEL);
      }
      await admin.from('embedding_models').delete().eq('id', ALT_MODEL);
    });

    it('makes an uploaded document searchable and records its status (finding N1)', async () => {
      const id = await createDocument(`Gauge calibration ${run}`, 'low');
      const result = await ingestDocumentText(
        admin,
        id,
        `Gauge calibration procedure ${run}. Every micrometer is calibrated against traceable standards every six months. ` +
          'Out-of-tolerance gauges are quarantined and the impact on released product is assessed.',
        { providerFactory: factory },
      );
      expect(result).toMatchObject({ documentId: id, modelId: DEFAULT_MODEL });
      expect(result.chunkCount).toBeGreaterThan(0);

      const { data: doc } = await admin
        .from('documents')
        .select('ingestion_status, chunk_count, ingestion_error, indexed_at')
        .eq('id', id)
        .single();
      expect(doc).toMatchObject({
        ingestion_status: 'indexed',
        chunk_count: result.chunkCount,
        ingestion_error: null,
      });
      expect(doc?.indexed_at).not.toBeNull();

      const { data: chunks } = await admin
        .from('document_chunks')
        .select('embedding_model_id')
        .eq('document_id', id);
      expect(chunks?.every((c) => c.embedding_model_id === DEFAULT_MODEL)).toBe(
        true,
      );

      const search = new HybridSearch(
        lowUser.client,
        hashEmbedder(DEFAULT_MODEL),
      );
      const hits = await search.search(
        `micrometer calibration traceable ${run}`,
        undefined,
        { limit: 5, similarityThreshold: 0 },
      );
      expect(search.lastMode).toBe('hybrid');
      expect(hits.map((h) => h.documentId)).toContain(id);
    });

    it('stores one chunk per clause with its path and breadcrumb by default', async () => {
      const id = await createDocument(
        `PR-QA-07 Measurement System Analysis ${run}`,
        'low',
      );
      const text =
        '# PR-QA-07 Measurement System Analysis\n\n## 4 Method\n\n### 4.2 Acceptance criteria\nA total gauge R&R below 10 percent is acceptable.\n\n## 5 Records\nStudies are stored in the register.';
      const result = await ingestDocumentText(admin, id, text, {
        providerFactory: factory,
      });
      expect(result.chunkCount).toBe(2);

      const { data } = await admin
        .from('document_chunks')
        .select('content, metadata')
        .eq('document_id', id)
        .order('chunk_index');
      const rows = (data ?? []) as Array<{
        content: string;
        metadata: { clause: string; path: string[] };
      }>;
      expect(rows.map((r) => r.metadata.clause)).toEqual(['4.2', '5']);
      expect(rows[0]!.metadata.path).toEqual([
        '4 Method',
        '4.2 Acceptance criteria',
      ]);
      expect(rows[0]!.content.split('\n')[0]).toBe(
        `PR-QA-07 Measurement System Analysis ${run} > 4 Method > 4.2 Acceptance criteria`,
      );
    });

    it('re-ingesting replaces the previous chunks instead of duplicating them', async () => {
      const id = await createDocument(`Reingest ${run}`, 'low');
      await ingestDocumentText(
        admin,
        id,
        'First version of the work instruction.',
        { providerFactory: factory },
      );
      const second = await ingestDocumentText(
        admin,
        id,
        'Second version of the work instruction.',
        { providerFactory: factory },
      );
      const { data: chunks } = await admin
        .from('document_chunks')
        .select('content')
        .eq('document_id', id);
      expect(chunks).toHaveLength(second.chunkCount);
      expect(
        chunks?.every((c) => (c.content as string).includes('Second version')),
      ).toBe(true);
    });

    it('marks the document failed, with the reason, when there is nothing to index', async () => {
      const id = await createDocument(`Empty ${run}`, 'low');
      await expect(
        ingestDocumentText(admin, id, '   ', { providerFactory: factory }),
      ).rejects.toThrow(/no extractable text/);
      const { data: doc } = await admin
        .from('documents')
        .select('ingestion_status, ingestion_error')
        .eq('id', id)
        .single();
      expect(doc).toMatchObject({
        ingestion_status: 'failed',
        ingestion_error: 'The document contains no extractable text.',
      });
    });

    it('marks the document failed when the embedder is down', async () => {
      const id = await createDocument(`Embedder down ${run}`, 'low');
      const down = (row: EmbeddingModelRow): EmbeddingProvider => ({
        ...hashEmbedder(row.id),
        embedDocuments: () =>
          Promise.reject(
            new EmbeddingError('Ollama embedding failed with HTTP 503'),
          ),
      });
      await expect(
        ingestDocumentText(admin, id, 'Some text to index.', {
          providerFactory: down,
        }),
      ).rejects.toThrow(/HTTP 503/);
      const { data: doc } = await admin
        .from('documents')
        .select('ingestion_status, ingestion_error')
        .eq('id', id)
        .single();
      expect(doc).toMatchObject({
        ingestion_status: 'failed',
        ingestion_error: 'Ollama embedding failed with HTTP 503',
      });
    });

    it('never stores upstream text from an unexpected error on the document', async () => {
      const id = await createDocument(`Bad reply ${run}`, 'low');
      const garbled = (row: EmbeddingModelRow): EmbeddingProvider => ({
        ...hashEmbedder(row.id),
        embedDocuments: () =>
          Promise.reject(
            new SyntaxError(
              'Unexpected token < in JSON at position 0: <html>internal proxy page</html>',
            ),
          ),
      });
      await expect(
        ingestDocumentText(admin, id, 'Some text to index.', {
          providerFactory: garbled,
        }),
      ).rejects.toThrow(SyntaxError);
      const { data: doc } = await admin
        .from('documents')
        .select('ingestion_error')
        .eq('id', id)
        .single();
      expect(doc?.ingestion_error).toBe(
        'Indexing failed because of an unexpected error; see the server log.',
      );
    });

    it('never returns a high-criticality chunk to a low-clearance user, on any path', async () => {
      const secretWord = `zircon${run}`;
      const id = await createDocument(`Restricted ${run}`, 'high');
      await ingestDocumentText(
        admin,
        id,
        `Restricted supplier cost model ${secretWord} with negotiated prices.`,
        { providerFactory: factory },
      );
      const query = `supplier cost model ${secretWord}`;

      const lowHybrid = await new HybridSearch(
        lowUser.client,
        hashEmbedder(DEFAULT_MODEL),
      ).search(query, undefined, { similarityThreshold: 0 });
      const lowLexicalSearch = new HybridSearch(
        lowUser.client,
        undefined,
        () => {
          throw new Error('embedder unavailable');
        },
      );
      const lowLexical = await lowLexicalSearch.search(query);
      expect(lowLexicalSearch.lastMode).toBe('lexical');
      const { data: lowFulltext } = await lowUser.client.rpc(
        'search_chunks_fulltext',
        { search_query: secretWord, match_count: 50 },
      );
      const { data: lowBm25, error: bm25Error } = await lowUser.client.rpc(
        'search_chunks_bm25',
        { search_query: secretWord, match_count: 50 },
      );
      expect(bm25Error).toBeNull();
      const { data: lowChunks } = await lowUser.client
        .from('document_chunks')
        .select('id')
        .eq('document_id', id);

      expect(lowHybrid.map((r) => r.documentId)).not.toContain(id);
      expect(lowLexical.map((r) => r.documentId)).not.toContain(id);
      expect(lowFulltext ?? []).toHaveLength(0);
      expect(lowBm25 ?? []).toHaveLength(0);
      expect(lowChunks ?? []).toHaveLength(0);

      const highHits = await new HybridSearch(
        highUser.client,
        hashEmbedder(DEFAULT_MODEL),
      ).search(query, undefined, { similarityThreshold: 0 });
      expect(highHits.map((r) => r.documentId)).toContain(id);
    });

    it('only compares a query with vectors of the same model (finding A.1.3)', async () => {
      const vector = `[${(await hashEmbedder(DEFAULT_MODEL).embedQuery('calibration')).join(',')}]`;
      const { data: sameModel, error } = await highUser.client.rpc(
        'search_chunks_vector',
        {
          query_embedding: vector,
          query_model_id: DEFAULT_MODEL,
          match_count: 50,
          similarity_threshold: -1,
        },
      );
      expect(error).toBeNull();
      expect((sameModel ?? []).length).toBeGreaterThan(0);

      const { data: otherModel } = await highUser.client.rpc(
        'search_chunks_vector',
        {
          query_embedding: vector,
          query_model_id: 'openai/text-embedding-3-small',
          match_count: 50,
          similarity_threshold: -1,
        },
      );
      expect(otherModel ?? []).toHaveLength(0);
    });

    it('re-indexes every chunk to a new model, then activates it; non-admins cannot start a switch', async () => {
      const { error: insertError } = await admin
        .from('embedding_models')
        .insert({
          id: ALT_MODEL,
          provider: 'test',
          model: 'hash-embed',
          dimension: ALT_DIM,
          is_active: false,
        });
      expect(insertError).toBeNull();

      const { error: denied } = await lowUser.client.rpc(
        'request_embedding_model_switch',
        { target_model_id: ALT_MODEL },
      );
      expect(denied?.code).toBe('42501');

      const { data: jobId, error: queueError } = await admin.rpc(
        'request_embedding_model_switch',
        { target_model_id: ALT_MODEL },
      );
      expect(queueError).toBeNull();

      const { error: secondQueue } = await admin.rpc(
        'request_embedding_model_switch',
        { target_model_id: DEFAULT_MODEL },
      );
      expect(secondQueue?.code).toBe('55006');

      // Until the job completes, queries keep using the old model.
      const { data: stillActive } = await admin
        .from('embedding_models')
        .select('id')
        .eq('is_active', true)
        .single();
      expect(stillActive?.id).toBe(DEFAULT_MODEL);

      const progress: number[] = [];
      const outcome = await runReindexJob(admin, {
        providerFactory: factory,
        onProgress: (p) => progress.push(p.done),
      });
      expect(outcome).toMatchObject({ jobId, targetModelId: ALT_MODEL });
      expect(progress.length).toBeGreaterThan(0);

      const { count: remaining } = await admin
        .from('document_chunks')
        .select('id', { count: 'exact', head: true })
        .neq('embedding_model_id', ALT_MODEL);
      expect(remaining).toBe(0);

      const { data: active } = await admin
        .from('embedding_models')
        .select('id')
        .eq('is_active', true)
        .single();
      expect(active?.id).toBe(ALT_MODEL);
      const { data: job } = await admin
        .from('reindex_jobs')
        .select('status, done_chunks')
        .eq('id', jobId)
        .single();
      expect(job?.status).toBe('done');

      // A search with the old model's embedder now degrades to lexical instead of mixing spaces.
      const search = new HybridSearch(
        highUser.client,
        hashEmbedder(DEFAULT_MODEL),
      );
      await search.search('calibration');
      expect(search.lastMode).toBe('lexical');

      // The new model's own 768-d embedder reaches the re-indexed chunks through its index.
      const altSearch = new HybridSearch(
        highUser.client,
        hashEmbedder(ALT_MODEL, ALT_DIM),
      );
      const altHits = await altSearch.search('calibration', undefined, {
        similarityThreshold: 0,
      });
      expect(altSearch.lastMode).toBe('hybrid');
      expect(altHits.length).toBeGreaterThan(0);

      // Switch back so the database is left as it was found.
      await admin.rpc('request_embedding_model_switch', {
        target_model_id: DEFAULT_MODEL,
      });
      await runReindexJob(admin, { providerFactory: factory });
      const { data: restored } = await admin
        .from('embedding_models')
        .select('id')
        .eq('is_active', true)
        .single();
      expect(restored?.id).toBe(DEFAULT_MODEL);
    });

    it('lets only the worker (service role) complete a re-index job', async () => {
      const { error } = await lowUser.client.rpc('complete_reindex_job', {
        job_id: 1,
      });
      expect(error).not.toBeNull();
    });
  },
);
