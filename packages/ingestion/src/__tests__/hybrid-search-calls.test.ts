import { type SupabaseClient } from '@supabase/supabase-js';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { type EmbeddingProvider } from '../embeddings';
import {
  DEFAULT_FULLTEXT_WEIGHT,
  DEFAULT_RERANK_CANDIDATES,
  DEFAULT_SIMILARITY_THRESHOLD,
  DEFAULT_VECTOR_WEIGHT,
  EmbeddingDimensionMismatchError,
  EmbeddingModelMismatchError,
  FILTER_OVERFETCH,
  HybridSearch,
  createHybridSearch,
  getActiveEmbeddingModel,
} from '../hybrid-search';

// What HybridSearch sends to the database, and how it reports each failure.
// hybrid-search.test.ts covers the retrieval behaviour itself.
const ACTIVE = {
  id: 'ollama/bge-m3',
  provider: 'ollama',
  model: 'bge-m3',
  dimension: 3,
};

type Call = { table?: string; fn?: string; method: string; args: unknown[] };
type Failure = 'models' | 'hybrid' | 'bm25' | 'documents';

function recordingClient(options: {
  fail?: Failure;
  hybridRows?: unknown[];
  fulltextRows?: unknown[];
  documents?: unknown[];
}) {
  const calls: Call[] = [];
  const error = (what: Failure) =>
    options.fail === what ? { message: `${what} down` } : null;
  const client = {
    from(table: string) {
      const result =
        table === 'embedding_models'
          ? { data: error('models') ? null : ACTIVE, error: error('models') }
          : { data: options.documents ?? [], error: error('documents') };
      const builder = {
        select: (...args: unknown[]) => (
          calls.push({ table, method: 'select', args }),
          builder
        ),
        eq: (...args: unknown[]) => (
          calls.push({ table, method: 'eq', args }),
          builder
        ),
        in: (...args: unknown[]) => (
          calls.push({ table, method: 'in', args }),
          Promise.resolve(result)
        ),
        maybeSingle: () => Promise.resolve(result),
      };
      return builder;
    },
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, method: 'rpc', args: [args] });
      const hybrid = fn === 'search_chunks_hybrid';
      return Promise.resolve({
        data: hybrid
          ? (options.hybridRows ?? [])
          : (options.fulltextRows ?? []),
        error: error(hybrid ? 'hybrid' : 'bm25'),
      });
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const provider: EmbeddingProvider = {
  modelId: ACTIVE.id,
  dimension: 3,
  embedQuery: () => Promise.resolve([0.1, 0.2, 0.3]),
  embedDocuments: (texts) => Promise.resolve(texts.map(() => [0.1, 0.2, 0.3])),
};

const rpcArgs = (calls: Call[]) =>
  calls.find((c) => c.method === 'rpc')!.args[0] as Record<string, unknown>;

const fulltext = (chunk: string, doc: string) => ({
  chunk_id: chunk,
  document_id: doc,
  content: chunk,
  chunk_index: 0,
  metadata: { clause: '4.2' },
  score: 0.5,
});
const document = (id: string) => ({
  id,
  title: `Doc ${id}`,
  criticality: 'low',
  doc_type: 'procedure',
  language: 'en',
  site: 'Plant 1',
  version: 'v1',
});

afterEach(() => vi.restoreAllMocks());

describe('getActiveEmbeddingModel', () => {
  it('reads the one row flagged active', async () => {
    const { client, calls } = recordingClient({});
    await expect(getActiveEmbeddingModel(client)).resolves.toEqual(ACTIVE);
    expect(calls).toContainEqual({
      table: 'embedding_models',
      method: 'eq',
      args: ['is_active', true],
    });
  });

  it('reports a database error with its message', async () => {
    const { client } = recordingClient({ fail: 'models' });
    await expect(getActiveEmbeddingModel(client)).rejects.toThrow(
      'Could not read the active embedding model: models down',
    );
  });
});

describe('error types', () => {
  it('name the two models, or say none is registered', () => {
    const mismatch = new EmbeddingModelMismatchError('a/b', 'c/d');
    expect(mismatch.name).toBe('EmbeddingModelMismatchError');
    expect(mismatch.message).toBe(
      'The query embedding model "a/b" differs from the index model "c/d".',
    );
    expect(new EmbeddingModelMismatchError('a/b', null).message).toBe(
      'No active embedding model is registered.',
    );
  });

  it('give the expected and actual dimension', () => {
    const error = new EmbeddingDimensionMismatchError('a/b', 1024, 768);
    expect(error.name).toBe('EmbeddingDimensionMismatchError');
    expect(error.message).toBe(
      'The embedder for "a/b" returned 768 dimensions; the registry expects 1024.',
    );
  });
});

describe('HybridSearch database calls', () => {
  it('starts in hybrid mode, not reranked', () => {
    const search = new HybridSearch(recordingClient({}).client, provider);
    expect(search.lastMode).toBe('hybrid');
    expect(search.lastReranked).toBe(false);
  });

  it('sends the default threshold and fusion weights', async () => {
    const { client, calls } = recordingClient({});
    await new HybridSearch(client, provider).search('q');
    expect(rpcArgs(calls)).toMatchObject({
      similarity_threshold: DEFAULT_SIMILARITY_THRESHOLD,
      vector_weight: DEFAULT_VECTOR_WEIGHT,
      fulltext_weight: DEFAULT_FULLTEXT_WEIGHT,
      match_count: 10,
    });
  });

  it('passes explicit threshold and weights through', async () => {
    const { client, calls } = recordingClient({});
    await new HybridSearch(client, provider).search('q', undefined, {
      similarityThreshold: 0.2,
      vectorWeight: 0.7,
      fulltextWeight: 0.3,
    });
    expect(rpcArgs(calls)).toMatchObject({
      similarity_threshold: 0.2,
      vector_weight: 0.7,
      fulltext_weight: 0.3,
    });
  });

  it('over-fetches only when a filter is actually set', async () => {
    const set = recordingClient({});
    await new HybridSearch(set.client, provider).search(
      'q',
      { site: 'Plant 1' },
      { limit: 5 },
    );
    expect(rpcArgs(set.calls).match_count).toBe(5 * FILTER_OVERFETCH);

    const unset = recordingClient({});
    await new HybridSearch(unset.client, provider).search(
      'q',
      { site: undefined, docType: undefined },
      { limit: 5 },
    );
    expect(rpcArgs(unset.calls).match_count).toBe(5);
  });

  it('fetches the default number of rerank candidates, never fewer than the limit', async () => {
    const reranker = {
      name: 'r',
      score: (_q: string, p: string[]) => Promise.resolve(p.map(() => 0)),
    };
    const defaults = recordingClient({});
    await new HybridSearch(
      defaults.client,
      provider,
      undefined,
      undefined,
      reranker,
    ).search('q', undefined, {
      limit: 5,
    });
    expect(rpcArgs(defaults.calls).match_count).toBe(DEFAULT_RERANK_CANDIDATES);

    const large = recordingClient({});
    await new HybridSearch(
      large.client,
      provider,
      undefined,
      undefined,
      reranker,
    ).search('q', undefined, {
      limit: 40,
    });
    expect(rpcArgs(large.calls).match_count).toBe(40);
  });

  it('does not call the reranker for a single candidate', async () => {
    const score = vi.fn(() => Promise.resolve([1]));
    const row = {
      ...fulltext('c1', 'd1'),
      similarity: 0.5,
      fulltext_rank: 0.5,
      combined_score: 0.1,
      doc_title: 'D',
    };
    const { client } = recordingClient({ hybridRows: [row] });
    const search = new HybridSearch(client, provider, undefined, undefined, {
      name: 'r',
      score,
    });
    expect(await search.search('q')).toHaveLength(1);
    expect(score).not.toHaveBeenCalled();
    expect(search.lastReranked).toBe(false);
  });

  it('reranks two candidates', async () => {
    const rows = ['a', 'bb'].map((c) => ({
      ...fulltext(c, 'd1'),
      similarity: 0.5,
      fulltext_rank: 0.5,
      combined_score: 0.1,
      doc_title: 'D',
    }));
    const { client } = recordingClient({ hybridRows: rows });
    const reranker = {
      name: 'r',
      score: (_q: string, p: string[]) =>
        Promise.resolve(p.map((x) => x.length)),
    };
    const search = new HybridSearch(
      client,
      provider,
      undefined,
      undefined,
      reranker,
    );
    expect((await search.search('q')).map((r) => r.content)).toEqual([
      'bb',
      'a',
    ]);
    expect(search.lastReranked).toBe(true);
  });

  it('reports a failed hybrid query', async () => {
    const { client } = recordingClient({ fail: 'hybrid' });
    await expect(
      new HybridSearch(client, provider).search('q'),
    ).rejects.toThrow('Hybrid search failed: hybrid down');
  });

  it('warns with a message when dense retrieval and the reranker fail', async () => {
    const messages: string[] = [];
    const { client } = recordingClient({ fulltextRows: [] });
    const down: EmbeddingProvider = {
      ...provider,
      embedQuery: () => Promise.reject(new Error('off')),
    };
    await new HybridSearch(client, down, undefined, (m) =>
      messages.push(m),
    ).search('q');
    expect(messages).toEqual([
      'Dense retrieval unavailable; falling back to lexical search',
    ]);
  });
});

describe('HybridSearch lexical fallback', () => {
  const down: EmbeddingProvider = {
    ...provider,
    embedQuery: () => Promise.reject(new Error('off')),
  };

  it('asks BM25 for the fetch count and looks up each document once', async () => {
    const { client, calls } = recordingClient({
      fulltextRows: [
        fulltext('c1', 'd1'),
        fulltext('c2', 'd1'),
        fulltext('c3', 'd2'),
      ],
      documents: [document('d1'), document('d2')],
    });
    const results = await new HybridSearch(client, down).search(
      'torque',
      undefined,
      { limit: 3 },
    );
    expect(rpcArgs(calls)).toEqual({ search_query: 'torque', match_count: 3 });
    expect(calls.filter((c) => c.table === 'documents')).toEqual([
      {
        table: 'documents',
        method: 'select',
        args: ['id, title, criticality, doc_type, language, site, version'],
      },
      { table: 'documents', method: 'in', args: ['id', ['d1', 'd2']] },
    ]);
    expect(results[0]).toEqual({
      chunkId: 'c1',
      documentId: 'd1',
      content: 'c1',
      chunkIndex: 0,
      metadata: { clause: '4.2' },
      similarity: 0,
      fulltextRank: 0.5,
      combinedScore: 0.5,
      document: {
        title: 'Doc d1',
        criticality: 'low',
        docType: 'procedure',
        language: 'en',
        site: 'Plant 1',
        version: 'v1',
      },
    });
  });

  it('skips the document lookup when BM25 finds nothing', async () => {
    const { client, calls } = recordingClient({ fulltextRows: [] });
    await expect(new HybridSearch(client, down).search('q')).resolves.toEqual(
      [],
    );
    expect(calls.some((c) => c.table === 'documents')).toBe(false);
  });

  it('reports a failed BM25 query and a failed document lookup', async () => {
    const bm25 = recordingClient({ fail: 'bm25' });
    await expect(
      new HybridSearch(bm25.client, down).search('q'),
    ).rejects.toThrow('BM25 search failed: bm25 down');
    const docs = recordingClient({
      fail: 'documents',
      fulltextRows: [fulltext('c1', 'd1')],
    });
    await expect(
      new HybridSearch(docs.client, down).search('q'),
    ).rejects.toThrow('Document lookup failed: documents down');
  });
});

describe('createHybridSearch', () => {
  it('uses the reranker only when RERANK_URL is set', async () => {
    // fetch is down: the registry embedder fails, so both searches go lexical.
    const lexical = () =>
      recordingClient({
        fulltextRows: [fulltext('a', 'd1'), fulltext('bb', 'd1')],
        documents: [document('d1')],
      }).client;
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unreachable'));
    const warnings: string[] = [];
    const without = createHybridSearch(
      lexical(),
      {},
      (m) => warnings.push(m),
    );
    await without.search('q');
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).startsWith('http://rerank.test'),
      ),
    ).toBe(false);

    const withUrl = createHybridSearch(
      lexical(),
      { RERANK_URL: 'http://rerank.test' },
      (m) => warnings.push(m),
    );
    await withUrl.search('q');
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).startsWith('http://rerank.test'),
      ),
    ).toBe(true);
    expect(warnings).toContain(
      'Reranker unavailable; keeping the hybrid order',
    );
  });

  it('logs degradations with a [search] prefix and the error message by default', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unreachable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await createHybridSearch(
      recordingClient({ fulltextRows: [] }).client,
      {},
    ).search('q');
    expect(warn).toHaveBeenCalledWith(
      '[search] Dense retrieval unavailable; falling back to lexical search',
      expect.any(String),
    );
  });
});
