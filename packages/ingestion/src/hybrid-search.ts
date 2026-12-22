/**
 * Hybrid retrieval over document chunks: dense (pgvector HNSW) + Okapi BM25,
 * fused with weighted Reciprocal Rank Fusion in SQL (public.search_chunks_hybrid).
 *
 * Every RPC runs with the caller's Supabase client, so row-level security
 * filters chunks by the user's criticality clearance.
 *
 * The query is always embedded with the active registry model, so it is only
 * ever compared with vectors from that same model. If no embedder is
 * available (no active model, provider down), the search degrades to
 * BM25-only and says so through `lastMode` instead of failing.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import {
  EMBEDDING_MODEL_COLUMNS,
  type EmbeddingModelRow,
  type EmbeddingProvider,
  createEmbeddingProviderForModel,
} from './embeddings';
import { type Reranker, orderByScore, rerankerFromEnv } from './rerank';

export interface SearchFilters {
  docType?: string;
  site?: string;
  language?: string;
}

export interface SearchOptions {
  /** Maximum number of results (default 10). */
  limit?: number;
  /** Minimum cosine similarity for the dense branch (default 0.3). */
  similarityThreshold?: number;
  /** RRF weight of the dense branch (default 0.6). */
  vectorWeight?: number;
  /** RRF weight of the lexical branch (default 0.4). */
  fulltextWeight?: number;
  /** First-stage candidates passed to the reranker (default 30); ignored without a reranker. */
  rerankCandidates?: number;
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  content: string;
  chunkIndex: number;
  metadata: Record<string, unknown>;
  similarity: number;
  fulltextRank: number;
  combinedScore: number;
  /** Cross-encoder score when the result was reranked. */
  rerankScore?: number;
  document: {
    title: string;
    criticality: string;
    docType: string | null;
    language: string | null;
    site: string | null;
    version: string | null;
  };
}

export type SearchMode = 'hybrid' | 'lexical';

export const DEFAULT_LIMIT = 10;
export const DEFAULT_SIMILARITY_THRESHOLD = 0.3;
export const DEFAULT_VECTOR_WEIGHT = 0.6;
export const DEFAULT_FULLTEXT_WEIGHT = 0.4;
/** With metadata filters, fetch this many times the limit so filtering does not leave the result short. */
export const FILTER_OVERFETCH = 4;
/** Candidates reranked by the cross-encoder when a reranker is configured. */
export const DEFAULT_RERANK_CANDIDATES = 30;

export class EmbeddingModelMismatchError extends Error {
  constructor(
    readonly queryModelId: string,
    readonly indexModelId: string | null,
  ) {
    super(
      indexModelId
        ? `The query embedding model "${queryModelId}" differs from the index model "${indexModelId}".`
        : 'No active embedding model is registered.',
    );
    this.name = 'EmbeddingModelMismatchError';
  }
}

/** Read the active registry model (null when none is active). */
export async function getActiveEmbeddingModel(
  supabase: SupabaseClient,
): Promise<EmbeddingModelRow | null> {
  const { data, error } = await supabase
    .from('embedding_models')
    .select(EMBEDDING_MODEL_COLUMNS)
    .eq('is_active', true)
    .maybeSingle();
  if (error)
    throw new Error(
      `Could not read the active embedding model: ${error.message}`,
    );
  return (data as EmbeddingModelRow | null) ?? null;
}

/**
 * Finding A.1.3: a query may only be compared with vectors produced by the
 * same model. Throws EmbeddingModelMismatchError otherwise; returns the active row.
 */
export async function assertQueryModelMatchesIndex(
  supabase: SupabaseClient,
  queryModelId: string,
): Promise<EmbeddingModelRow> {
  const active = await getActiveEmbeddingModel(supabase);
  if (!active || active.id !== queryModelId)
    throw new EmbeddingModelMismatchError(queryModelId, active?.id ?? null);
  return active;
}

/**
 * The embedder answered with a vector of another size than its registry entry
 * (for example a different model behind the same Ollama tag). The database
 * rejects such a query, so dense retrieval is skipped instead.
 */
export class EmbeddingDimensionMismatchError extends Error {
  constructor(
    readonly modelId: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(
      `The embedder for "${modelId}" returned ${actual} dimensions; the registry expects ${expected}.`,
    );
    this.name = 'EmbeddingDimensionMismatchError';
  }
}

type ProviderFactory = (row: EmbeddingModelRow) => EmbeddingProvider;
type WarnSink = (message: string, error: unknown) => void;

export class HybridSearch {
  private mode: SearchMode = 'hybrid';
  private reranked = false;
  private embeddingModelId: string | null = null;

  /**
   * @param embeddingProvider optional fixed provider (tests, ingestion); it is
   *   checked against the active model before every search.
   */
  constructor(
    private readonly supabase: SupabaseClient,
    private readonly embeddingProvider?: EmbeddingProvider,
    private readonly providerFactory: ProviderFactory = (row) =>
      createEmbeddingProviderForModel(row),
    private readonly warn: WarnSink = () => undefined,
    private readonly reranker: Reranker | null = null,
  ) {}

  /** Which retrieval mode the last search used. */
  get lastMode(): SearchMode {
    return this.mode;
  }

  /** Registry id of the model that embedded the last query; null when the last search was lexical only. */
  get lastEmbeddingModelId(): string | null {
    return this.embeddingModelId;
  }

  /** Whether the last search was re-ordered by the cross-encoder. */
  get lastReranked(): boolean {
    return this.reranked;
  }

  private async queryEmbedding(
    query: string,
  ): Promise<{ modelId: string; vector: number[] } | null> {
    try {
      let provider = this.embeddingProvider;
      let active: EmbeddingModelRow | null;
      if (provider) {
        active = await assertQueryModelMatchesIndex(
          this.supabase,
          provider.modelId,
        );
      } else {
        active = await getActiveEmbeddingModel(this.supabase);
        if (!active) throw new EmbeddingModelMismatchError('none', null);
        provider = this.providerFactory(active);
      }
      const vector = await provider.embedQuery(query);
      if (vector.length !== active.dimension)
        throw new EmbeddingDimensionMismatchError(
          active.id,
          active.dimension,
          vector.length,
        );
      return { modelId: provider.modelId, vector };
    } catch (error) {
      this.warn(
        'Dense retrieval unavailable; falling back to lexical search',
        error,
      );
      return null;
    }
  }

  async search(
    query: string,
    filters?: SearchFilters,
    options?: SearchOptions,
  ): Promise<SearchResult[]> {
    const limit = options?.limit ?? DEFAULT_LIMIT;
    const firstStage = this.reranker
      ? Math.max(limit, options?.rerankCandidates ?? DEFAULT_RERANK_CANDIDATES)
      : limit;
    const fetchCount =
      filters && Object.values(filters).some(Boolean)
        ? firstStage * FILTER_OVERFETCH
        : firstStage;
    const embedded = await this.queryEmbedding(query);
    this.embeddingModelId = embedded?.modelId ?? null;

    let rows: SearchResult[];
    if (embedded) {
      this.mode = 'hybrid';
      const { data, error } = await this.supabase.rpc('search_chunks_hybrid', {
        query_embedding: `[${embedded.vector.join(',')}]`,
        query_model_id: embedded.modelId,
        search_query: query,
        match_count: fetchCount,
        similarity_threshold:
          options?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD,
        vector_weight: options?.vectorWeight ?? DEFAULT_VECTOR_WEIGHT,
        fulltext_weight: options?.fulltextWeight ?? DEFAULT_FULLTEXT_WEIGHT,
      });
      if (error) throw new Error(`Hybrid search failed: ${error.message}`);
      rows = ((data ?? []) as RawHybridResult[]).map(mapHybrid);
    } else {
      this.mode = 'lexical';
      rows = await this.lexicalSearch(query, fetchCount);
    }
    const candidates = (filters ? applyFilters(rows, filters) : rows).slice(
      0,
      firstStage,
    );
    return (await this.rerank(query, candidates)).slice(0, limit);
  }

  /** Re-orders candidates with the cross-encoder; on failure keeps the first-stage order. */
  private async rerank(
    query: string,
    candidates: SearchResult[],
  ): Promise<SearchResult[]> {
    this.reranked = false;
    if (!this.reranker || candidates.length < 2) return candidates;
    try {
      const scores = await this.reranker.score(
        query,
        candidates.map((c) => c.content),
      );
      this.reranked = true;
      return orderByScore(scores).map((i) => ({
        ...candidates[i]!,
        rerankScore: scores[i],
      }));
    } catch (error) {
      this.warn('Reranker unavailable; keeping the hybrid order', error);
      return candidates;
    }
  }

  private async lexicalSearch(
    query: string,
    limit: number,
  ): Promise<SearchResult[]> {
    const { data, error } = await this.supabase.rpc('search_chunks_bm25', {
      search_query: query,
      match_count: limit,
    });
    if (error) throw new Error(`BM25 search failed: ${error.message}`);
    const raw = (data ?? []) as RawFulltextResult[];
    if (raw.length === 0) return [];

    const ids = [...new Set(raw.map((r) => r.document_id))];
    const { data: docs, error: docError } = await this.supabase
      .from('documents')
      .select('id, title, criticality, doc_type, language, site, version')
      .in('id', ids);
    if (docError)
      throw new Error(`Document lookup failed: ${docError.message}`);
    const byId = new Map(((docs ?? []) as RawDocument[]).map((d) => [d.id, d]));

    // A chunk whose document is not visible to the caller is dropped (RLS on documents).
    return raw.flatMap((r) => {
      const doc = byId.get(r.document_id);
      if (!doc) return [];
      return [
        {
          chunkId: r.chunk_id,
          documentId: r.document_id,
          content: r.content,
          chunkIndex: r.chunk_index,
          metadata: r.metadata ?? {},
          similarity: 0,
          fulltextRank: r.score,
          combinedScore: r.score,
          document: {
            title: doc.title,
            criticality: doc.criticality,
            docType: doc.doc_type,
            language: doc.language,
            site: doc.site,
            version: doc.version,
          },
        },
      ];
    });
  }
}

interface RawHybridResult {
  chunk_id: string;
  document_id: string;
  content: string;
  chunk_index: number;
  metadata: Record<string, unknown> | null;
  similarity: number;
  fulltext_rank: number;
  combined_score: number;
  doc_title: string;
  doc_criticality: string;
  doc_type: string | null;
  doc_language: string | null;
  doc_site: string | null;
  doc_version: string | null;
}

interface RawFulltextResult {
  chunk_id: string;
  document_id: string;
  content: string;
  chunk_index: number;
  metadata: Record<string, unknown> | null;
  score: number;
}

interface RawDocument {
  id: string;
  title: string;
  criticality: string;
  doc_type: string | null;
  language: string | null;
  site: string | null;
  version: string | null;
}

function mapHybrid(raw: RawHybridResult): SearchResult {
  return {
    chunkId: raw.chunk_id,
    documentId: raw.document_id,
    content: raw.content,
    chunkIndex: raw.chunk_index,
    metadata: raw.metadata ?? {},
    similarity: raw.similarity,
    fulltextRank: raw.fulltext_rank,
    combinedScore: raw.combined_score,
    document: {
      title: raw.doc_title,
      criticality: raw.doc_criticality,
      docType: raw.doc_type,
      language: raw.doc_language,
      site: raw.doc_site,
      version: raw.doc_version,
    },
  };
}

export function applyFilters(
  results: SearchResult[],
  filters: SearchFilters,
): SearchResult[] {
  const eq = (a: string | null, b: string | undefined) =>
    !b || a?.toLowerCase() === b.toLowerCase();
  return results.filter(
    (r) =>
      eq(r.document.docType, filters.docType) &&
      eq(r.document.site, filters.site) &&
      eq(r.document.language, filters.language),
  );
}

/**
 * The search used by API routes: active registry embedder, and the
 * cross-encoder reranker when RERANK_URL is set. Degradations (no embedder,
 * reranker down) are reported through `warn` and never fail the request.
 */
export function createHybridSearch(
  supabase: SupabaseClient,
  env: Record<string, string | undefined> = process.env,
  warn: WarnSink = (message, error) =>
    console.warn(
      `[search] ${message}`,
      error instanceof Error ? error.message : error,
    ),
): HybridSearch {
  return new HybridSearch(
    supabase,
    undefined,
    undefined,
    warn,
    rerankerFromEnv(env),
  );
}
