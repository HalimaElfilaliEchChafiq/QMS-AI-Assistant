import { type SupabaseClient } from '@supabase/supabase-js';

import { describe, expect, it } from 'vitest';

import { type EmbeddingProvider } from '../embeddings';
import {
  EmbeddingDimensionMismatchError,
  EmbeddingModelMismatchError,
  HybridSearch,
  type SearchResult,
  applyFilters,
  assertQueryModelMatchesIndex,
} from '../hybrid-search';

const ACTIVE = {
  id: 'ollama/nomic-embed-text',
  provider: 'ollama',
  model: 'nomic-embed-text',
  dimension: 3,
};

/** Minimal stand-in for the parts of the Supabase client HybridSearch uses. */
function stubClient(options: {
  active?: typeof ACTIVE | null;
  hybridRows?: unknown[];
  fulltextRows?: unknown[];
  documents?: unknown[];
}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const client = {
    from(table: string) {
      const result =
        table === 'embedding_models'
          ? { data: options.active ?? null, error: null }
          : { data: options.documents ?? [], error: null };
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => Promise.resolve(result),
        maybeSingle: () => Promise.resolve(result),
      };
      return builder;
    },
    rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      const data =
        fn === 'search_chunks_hybrid'
          ? (options.hybridRows ?? [])
          : (options.fulltextRows ?? []);
      return Promise.resolve({ data, error: null });
    },
  };
  return { client: client as unknown as SupabaseClient, rpcCalls };
}

const provider = (modelId: string): EmbeddingProvider => ({
  modelId,
  dimension: 3,
  embedQuery: () => Promise.resolve([0.1, 0.2, 0.3]),
  embedDocuments: (texts) => Promise.resolve(texts.map(() => [0.1, 0.2, 0.3])),
});

const hybridRow = {
  chunk_id: 'c1',
  document_id: 'd1',
  content: 'Calibration intervals are defined in WI-07.',
  chunk_index: 0,
  metadata: null,
  similarity: 0.8,
  fulltext_rank: 0.5,
  combined_score: 0.02,
  doc_title: 'Measurement procedure',
  doc_criticality: 'low',
  doc_type: 'procedure',
  doc_language: 'en',
  doc_site: 'Plant 1',
  doc_version: 'v2',
};

describe('assertQueryModelMatchesIndex', () => {
  it('accepts the active model and returns its registry row', async () => {
    await expect(
      assertQueryModelMatchesIndex(
        stubClient({ active: ACTIVE }).client,
        ACTIVE.id,
      ),
    ).resolves.toEqual(ACTIVE);
  });

  it('rejects any other model (finding A.1.3)', async () => {
    await expect(
      assertQueryModelMatchesIndex(
        stubClient({ active: ACTIVE }).client,
        'openai/text-embedding-3-small',
      ),
    ).rejects.toBeInstanceOf(EmbeddingModelMismatchError);
  });

  it('rejects when no model is active', async () => {
    await expect(
      assertQueryModelMatchesIndex(
        stubClient({ active: null }).client,
        ACTIVE.id,
      ),
    ).rejects.toThrow(/No active embedding model/);
  });
});

describe('HybridSearch', () => {
  it('embeds the query with the active model and passes that model id to SQL', async () => {
    const { client, rpcCalls } = stubClient({
      active: ACTIVE,
      hybridRows: [hybridRow],
    });
    const search = new HybridSearch(client, provider(ACTIVE.id));
    const results = await search.search('calibration interval', undefined, {
      limit: 5,
    });

    expect(search.lastMode).toBe('hybrid');
    expect(search.lastEmbeddingModelId).toBe(ACTIVE.id);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toMatchObject({
      fn: 'search_chunks_hybrid',
      args: {
        query_model_id: ACTIVE.id,
        match_count: 5,
        search_query: 'calibration interval',
      },
    });
    expect(rpcCalls[0]!.args.query_embedding).toBe('[0.1,0.2,0.3]');
    expect(results[0]).toMatchObject({
      chunkId: 'c1',
      metadata: {},
      document: { title: 'Measurement procedure', site: 'Plant 1' },
    });
  });

  it('builds the query embedder from the registry when none is injected', async () => {
    const { client, rpcCalls } = stubClient({ active: ACTIVE, hybridRows: [] });
    const built: string[] = [];
    const search = new HybridSearch(client, undefined, (row) => {
      built.push(row.id);
      return provider(row.id);
    });
    await search.search('q');
    expect(built).toEqual([ACTIVE.id]);
    expect(rpcCalls[0]!.args.query_model_id).toBe(ACTIVE.id);
  });

  it('never sends a vector from a different model; it falls back to lexical search and warns', async () => {
    const { client, rpcCalls } = stubClient({
      active: ACTIVE,
      fulltextRows: [
        {
          chunk_id: 'c1',
          document_id: 'd1',
          content: 'x',
          chunk_index: 0,
          metadata: null,
          score: 0.4,
        },
      ],
      documents: [
        {
          id: 'd1',
          title: 'Doc',
          criticality: 'low',
          doc_type: null,
          language: 'en',
          site: null,
          version: 'v1',
        },
      ],
    });
    const warnings: unknown[] = [];
    const search = new HybridSearch(
      client,
      provider('openai/text-embedding-3-small'),
      undefined,
      (_m, e) => warnings.push(e),
    );
    const results = await search.search('q');

    expect(search.lastMode).toBe('lexical');
    expect(search.lastEmbeddingModelId).toBeNull();
    expect(rpcCalls.map((c) => c.fn)).toEqual(['search_chunks_bm25']);
    expect(warnings[0]).toBeInstanceOf(EmbeddingModelMismatchError);
    expect(results[0]).toMatchObject({
      similarity: 0,
      fulltextRank: 0.4,
      document: { title: 'Doc' },
    });
  });

  it('falls back to lexical search when the embedder returns another dimension than the registry', async () => {
    const { client, rpcCalls } = stubClient({ active: ACTIVE });
    const wrongSize: EmbeddingProvider = {
      ...provider(ACTIVE.id),
      embedQuery: () => Promise.resolve([0.1, 0.2, 0.3, 0.4]),
    };
    const warnings: unknown[] = [];
    const search = new HybridSearch(client, wrongSize, undefined, (_m, e) =>
      warnings.push(e),
    );
    await search.search('q');

    expect(search.lastMode).toBe('lexical');
    expect(search.lastEmbeddingModelId).toBeNull();
    expect(rpcCalls.map((c) => c.fn)).toEqual(['search_chunks_bm25']);
    expect(warnings[0]).toBeInstanceOf(EmbeddingDimensionMismatchError);
    expect(warnings[0]).toMatchObject({ expected: 3, actual: 4 });
  });

  it('falls back to lexical search when the embedder is down', async () => {
    const { client } = stubClient({ active: ACTIVE });
    const down: EmbeddingProvider = {
      ...provider(ACTIVE.id),
      embedQuery: () => Promise.reject(new Error('connection refused')),
    };
    const search = new HybridSearch(client, down);
    await expect(search.search('q')).resolves.toEqual([]);
    expect(search.lastMode).toBe('lexical');
  });

  it('drops lexical hits whose document the caller cannot see', async () => {
    const { client } = stubClient({
      active: null,
      fulltextRows: [
        {
          chunk_id: 'c1',
          document_id: 'visible',
          content: 'a',
          chunk_index: 0,
          metadata: {},
          score: 1,
        },
        {
          chunk_id: 'c2',
          document_id: 'hidden',
          content: 'b',
          chunk_index: 0,
          metadata: {},
          score: 1,
        },
      ],
      documents: [
        {
          id: 'visible',
          title: 'V',
          criticality: 'low',
          doc_type: null,
          language: null,
          site: null,
          version: null,
        },
      ],
    });
    const results = await new HybridSearch(client).search('q');
    expect(results.map((r) => r.documentId)).toEqual(['visible']);
  });
});

describe('applyFilters', () => {
  const make = (
    docType: string | null,
    site: string | null,
    language: string | null,
  ) => ({ document: { docType, site, language } }) as unknown as SearchResult;

  it('matches case-insensitively and ignores unset filters', () => {
    const rows = [
      make('Procedure', 'Plant 1', 'en'),
      make('Work instruction', 'Plant 2', 'en'),
      make(null, null, null),
    ];
    expect(applyFilters(rows, { docType: 'procedure' })).toEqual([rows[0]]);
    expect(applyFilters(rows, { language: 'EN', site: 'plant 2' })).toEqual([
      rows[1],
    ]);
    expect(applyFilters(rows, {})).toEqual(rows);
  });
});

describe('HybridSearch with a reranker', () => {
  const rows = ['first', 'second', 'third'].map((content, i) => ({
    ...hybridRow,
    chunk_id: `c${i}`,
    content,
  }));
  const byLength = {
    name: 'fake',
    score: (_q: string, passages: string[]) =>
      Promise.resolve(passages.map((p) => p.length)),
  };

  it('fetches more candidates, re-orders them by cross-encoder score and trims to the limit', async () => {
    const { client, rpcCalls } = stubClient({
      active: ACTIVE,
      hybridRows: rows,
    });
    const search = new HybridSearch(
      client,
      provider(ACTIVE.id),
      undefined,
      undefined,
      byLength,
    );
    const results = await search.search('q', undefined, {
      limit: 2,
      rerankCandidates: 3,
    });
    expect(rpcCalls[0]).toMatchObject({ args: { match_count: 3 } });
    expect(results.map((r) => r.content)).toEqual(['second', 'first']);
    expect(results[0]!.rerankScore).toBe(6);
    expect(search.lastReranked).toBe(true);
  });

  it('keeps the hybrid order and reports it when the reranker fails', async () => {
    const warnings: string[] = [];
    const failing = {
      name: 'down',
      score: () => Promise.reject(new Error('connection refused')),
    };
    const { client } = stubClient({ active: ACTIVE, hybridRows: rows });
    const search = new HybridSearch(
      client,
      provider(ACTIVE.id),
      undefined,
      (m) => warnings.push(m),
      failing,
    );
    const results = await search.search('q', undefined, { limit: 3 });
    expect(results.map((r) => r.content)).toEqual(['first', 'second', 'third']);
    expect(search.lastReranked).toBe(false);
    expect(warnings).toHaveLength(1);
  });
});
