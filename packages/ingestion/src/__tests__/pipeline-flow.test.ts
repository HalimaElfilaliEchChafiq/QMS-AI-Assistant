/**
 * Control flow of the ingestion pipeline and the re-index worker against a
 * scripted database: each table answers its queries in call order. The SQL
 * itself (RLS, the replace and activation functions) is covered by
 * integration/pipeline.int.test.ts against local Supabase.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { describe, expect, it, vi } from 'vitest';

import { EmbeddingError, type EmbeddingProvider } from '../embeddings';
import {
  IngestionError,
  MAX_COMPLETION_ATTEMPTS,
  ingestDocumentText,
  runReindexJob,
  safeIngestionMessage,
} from '../pipeline';

interface Reply {
  data?: unknown;
  error?: { message: string; code?: string } | null;
  count?: number | null;
}

interface Call {
  table: string;
  ops: Array<[string, unknown[]]>;
}

/** A Supabase client whose queries resolve to scripted replies, per table and per RPC. */
function scriptedDb(script: {
  tables?: Partial<Record<string, Reply[]>>;
  rpc?: Record<string, Reply[]>;
}) {
  const calls: Call[] = [];
  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  const next = (queue: Reply[] | undefined) => ({
    data: null,
    error: null,
    count: null,
    ...(queue?.shift() ?? {}),
  });
  const from = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const builder: object = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            const reply = next(script.tables?.[table]);
            return (
              resolve: (value: unknown) => unknown,
              reject: (reason: unknown) => unknown,
            ) => Promise.resolve(reply).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            call.ops.push([String(prop), args]);
            return builder;
          };
        },
      },
    );
    return builder;
  };
  const rpc = async (name: string, args: unknown) => {
    rpcCalls.push({ name, args });
    return next(script.rpc?.[name]);
  };
  return {
    db: { from, rpc } as unknown as SupabaseClient,
    calls,
    rpcCalls,
    /** The update payloads sent to a table, in order. */
    updates: (table: string) =>
      calls
        .filter((c) => c.table === table)
        .flatMap((c) => c.ops.filter(([op]) => op === 'update'))
        .map(([, args]) => args[0] as Record<string, unknown>),
  };
}

const MODEL = {
  id: 'bge-m3',
  provider: 'local',
  model: 'BAAI/bge-m3',
  dimension: 2,
};

function fakeProvider(
  embed: (texts: string[]) => Promise<number[][]> = async (texts) =>
    texts.map((_, i) => [i, 0.5]),
): EmbeddingProvider & { embedDocuments: ReturnType<typeof vi.fn> } {
  return {
    modelId: MODEL.id,
    dimension: 2,
    embedQuery: async () => [0, 0],
    embedDocuments: vi.fn(embed),
  };
}

const twoChunks = () => [
  { content: '7.1 Scope', index: 0, metadata: { clause: '7.1' } },
  { content: '7.2 Records', index: 1 },
];

describe('ingestDocumentText', () => {
  it('stores every chunk with its vector and marks the document indexed', async () => {
    const fake = scriptedDb({
      tables: {
        documents: [{}, { data: { title: 'PR-QA-08 Calibration' } }, {}],
        embedding_models: [{ data: MODEL }],
      },
      rpc: { replace_document_chunks: [{}] },
    });
    const provider = fakeProvider();
    const chunker = vi.fn(twoChunks);

    const result = await ingestDocumentText(fake.db, 'doc-1', 'text', {
      chunker,
      providerFactory: () => provider,
    });

    expect(result).toEqual({
      documentId: 'doc-1',
      chunkCount: 2,
      modelId: 'bge-m3',
    });
    expect(chunker).toHaveBeenCalledWith('text', {
      title: 'PR-QA-08 Calibration',
    });
    expect(provider.embedDocuments).toHaveBeenCalledWith([
      '7.1 Scope',
      '7.2 Records',
    ]);
    expect(fake.rpcCalls).toEqual([
      {
        name: 'replace_document_chunks',
        args: {
          p_document_id: 'doc-1',
          p_model_id: 'bge-m3',
          p_chunks: [
            {
              content: '7.1 Scope',
              chunk_index: 0,
              metadata: { clause: '7.1' },
              embedding: '[0,0.5]',
            },
            {
              content: '7.2 Records',
              chunk_index: 1,
              metadata: {},
              embedding: '[1,0.5]',
            },
          ],
        },
      },
    ]);
    const [processing, indexed] = fake.updates('documents');
    expect(processing).toEqual({
      ingestion_status: 'processing',
      ingestion_error: null,
    });
    expect(indexed).toMatchObject({
      ingestion_status: 'indexed',
      chunk_count: 2,
    });
    expect(typeof indexed!.indexed_at).toBe('string');
  });

  it.each([
    {
      name: 'the document has no text',
      tables: {
        documents: [{}, { data: { title: 'Empty' } }, {}],
      },
      chunker: () => [],
      message: 'The document contains no extractable text.',
    },
    {
      name: 'the document row cannot be read',
      tables: {
        documents: [{}, { error: { message: 'gone' } }, {}],
      },
      chunker: twoChunks,
      message: 'Could not read document doc-1',
    },
    {
      name: 'no embedding model is active',
      tables: {
        documents: [{}, { data: { title: 'T' } }, {}],
        embedding_models: [{ data: null }],
      },
      chunker: twoChunks,
      message: 'No active embedding model is registered.',
    },
  ])(
    'marks the document failed with the reason when $name',
    async ({ tables, chunker, message }) => {
      const fake = scriptedDb({ tables });
      await expect(
        ingestDocumentText(fake.db, 'doc-1', 'text', {
          chunker,
          providerFactory: () => fakeProvider(),
        }),
      ).rejects.toThrow(message);
      expect(fake.updates('documents').at(-1)).toEqual({
        ingestion_status: 'failed',
        ingestion_error: message,
      });
      expect(fake.rpcCalls).toEqual([]);
    },
  );

  it('keeps the previous chunks and reports the error when storing fails', async () => {
    const fake = scriptedDb({
      tables: {
        documents: [{}, { data: { title: 'T' } }, {}],
        embedding_models: [{ data: MODEL }],
      },
      rpc: { replace_document_chunks: [{ error: { message: 'deadlock' } }] },
    });
    await expect(
      ingestDocumentText(fake.db, 'doc-1', 'text', {
        chunker: twoChunks,
        providerFactory: () => fakeProvider(),
      }),
    ).rejects.toThrow('Could not store chunks: deadlock');
    expect(fake.updates('documents').at(-1)?.ingestion_status).toBe('failed');
  });

  it('stores a generic message for an unexpected error and rethrows the original', async () => {
    const fake = scriptedDb({
      tables: {
        documents: [{}, { data: { title: 'T' } }, {}],
        embedding_models: [{ data: MODEL }],
      },
    });
    const upstream = new Error('upstream said: secret-token-123');
    await expect(
      ingestDocumentText(fake.db, 'doc-1', 'text', {
        chunker: twoChunks,
        providerFactory: () =>
          fakeProvider(async () => {
            throw upstream;
          }),
      }),
    ).rejects.toBe(upstream);
    const stored = fake.updates('documents').at(-1)!;
    expect(stored.ingestion_error).toBe(safeIngestionMessage(upstream));
    expect(String(stored.ingestion_error)).not.toContain('secret');
  });

  it('fails before indexing when the status cannot be written', async () => {
    const fake = scriptedDb({
      tables: { documents: [{ error: { message: 'read-only' } }] },
    });
    await expect(
      ingestDocumentText(fake.db, 'doc-1', 'text', { chunker: twoChunks }),
    ).rejects.toThrow('Could not update document status: read-only');
  });
});

describe('safeIngestionMessage', () => {
  it('keeps messages written by the pipeline and the embedders, capped in length', () => {
    expect(safeIngestionMessage(new IngestionError('No model'))).toBe(
      'No model',
    );
    expect(
      safeIngestionMessage(new EmbeddingError('x'.repeat(2000))),
    ).toHaveLength(1000);
  });
});

describe('runReindexJob', () => {
  const job = { data: [{ id: 7, target_model_id: 'bge-m3' }] };
  const rows = (...ids: string[]) => ({
    data: ids.map((id) => ({ id, content: `chunk ${id}` })),
  });

  it('returns null when no job is queued or abandoned', async () => {
    const fake = scriptedDb({ tables: { reindex_jobs: [{ data: [] }] } });
    expect(await runReindexJob(fake.db)).toBeNull();
    const claim = fake.calls[0]!;
    expect(claim.ops.find(([op]) => op === 'or')?.[1][0]).toMatch(
      /^status\.eq\.queued,and\(status\.eq\.running,updated_at\.lt\./,
    );
  });

  it('re-embeds the chunks on another model, reports progress and activates the model', async () => {
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, {}, {}],
        embedding_models: [{ data: MODEL }],
        document_chunks: [{ count: 3 }, rows('a', 'b'), {}, {}, { data: [] }],
      },
      rpc: { complete_reindex_job: [{}] },
    });
    const provider = fakeProvider();
    const onProgress = vi.fn();

    const result = await runReindexJob(fake.db, {
      providerFactory: () => provider,
      onProgress,
    });

    expect(result).toEqual({
      jobId: 7,
      targetModelId: 'bge-m3',
      done: 2,
      total: 3,
    });
    expect(onProgress).toHaveBeenCalledWith({
      jobId: 7,
      targetModelId: 'bge-m3',
      done: 2,
      total: 3,
    });
    expect(fake.updates('document_chunks')).toEqual([
      { embedding: '[0,0.5]', embedding_model_id: 'bge-m3' },
      { embedding: '[1,0.5]', embedding_model_id: 'bge-m3' },
    ]);
    expect(fake.updates('reindex_jobs').map((u) => u.status ?? null)).toEqual([
      'running',
      null,
      null,
    ]);
    expect(fake.rpcCalls).toEqual([
      { name: 'complete_reindex_job', args: { job_id: 7 } },
    ]);
  });

  it('scans again when a document was indexed while the worker ran (55000)', async () => {
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, {}, {}, {}],
        embedding_models: [{ data: MODEL }],
        document_chunks: [
          { count: 1 },
          rows('a'),
          {},
          { data: [] },
          rows('late'),
          {},
          { data: [] },
        ],
      },
      rpc: {
        complete_reindex_job: [
          { error: { message: 'chunks on another model', code: '55000' } },
          {},
        ],
      },
    });
    const result = await runReindexJob(fake.db, {
      providerFactory: () => fakeProvider(),
    });
    expect(result?.done).toBe(2);
    expect(fake.rpcCalls).toHaveLength(2);
  });

  it(`gives up after ${MAX_COMPLETION_ATTEMPTS} activation attempts and marks the job failed`, async () => {
    const busy = { error: { message: 'still busy', code: '55000' } };
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, {}, {}],
        embedding_models: [{ data: MODEL }],
        document_chunks: [
          { count: 0 },
          { data: [] },
          { data: [] },
          { data: [] },
        ],
      },
      rpc: { complete_reindex_job: [busy, busy, busy] },
    });
    await expect(
      runReindexJob(fake.db, { providerFactory: () => fakeProvider() }),
    ).rejects.toThrow('Could not activate bge-m3: still busy');
    expect(fake.rpcCalls).toHaveLength(MAX_COMPLETION_ATTEMPTS);
    expect(fake.updates('reindex_jobs').at(-1)).toMatchObject({
      status: 'failed',
      error: 'Could not activate bge-m3: still busy',
    });
  });

  it('does not retry activation for any other database error', async () => {
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, {}, {}],
        embedding_models: [{ data: MODEL }],
        document_chunks: [{ count: 0 }, { data: [] }],
      },
      rpc: {
        complete_reindex_job: [{ error: { message: 'denied', code: '42501' } }],
      },
    });
    await expect(
      runReindexJob(fake.db, { providerFactory: () => fakeProvider() }),
    ).rejects.toThrow('Could not activate bge-m3: denied');
    expect(fake.rpcCalls).toHaveLength(1);
  });

  it('marks the job failed when the target model is not registered', async () => {
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, {}],
        embedding_models: [{ data: null, error: { message: 'no rows' } }],
      },
    });
    await expect(runReindexJob(fake.db)).rejects.toThrow(
      'Unknown target model bge-m3',
    );
    expect(fake.updates('reindex_jobs').at(-1)).toMatchObject({
      status: 'failed',
      error: 'Unknown target model bge-m3',
    });
  });

  it('says so when the failure itself cannot be recorded', async () => {
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, { error: { message: 'connection lost' } }],
        embedding_models: [{ data: null }],
      },
    });
    await expect(runReindexJob(fake.db)).rejects.toThrow(
      'Re-index failed and the job status could not be saved: connection lost',
    );
  });

  it('stops with the reason when a chunk cannot be read or updated', async () => {
    const fake = scriptedDb({
      tables: {
        reindex_jobs: [job, {}, {}],
        embedding_models: [{ data: MODEL }],
        document_chunks: [
          { count: 1 },
          rows('a'),
          { error: { message: 'locked' } },
        ],
      },
    });
    await expect(
      runReindexJob(fake.db, { providerFactory: () => fakeProvider() }),
    ).rejects.toThrow('Could not update chunk a: locked');
  });

  it('reports a claim error instead of skipping the job', async () => {
    const fake = scriptedDb({
      tables: { reindex_jobs: [{ error: { message: 'timeout' } }] },
    });
    await expect(runReindexJob(fake.db)).rejects.toThrow(
      'Could not claim the re-index job: timeout',
    );
  });
});
