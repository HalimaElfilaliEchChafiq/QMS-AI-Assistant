/**
 * Embedding providers.
 *
 * The provider used for a query or for ingestion is always built from a row
 * of public.embedding_models (the registry), never from the chat LLM mode:
 * vectors and queries therefore always come from the same model
 * (docs/adr/0003-embedding-registry.md). Keys are read from the server
 * environment only (EMBEDDING_API_KEY), with no fallback to other keys.
 */

export interface EmbeddingProvider {
  /** Registry id (public.embedding_models.id) of the model that produces the vectors. */
  readonly modelId: string;
  readonly dimension: number;
  embed(text: string): Promise<number[]>;
  embedBatch(texts: string[]): Promise<number[][]>;
}

export interface EmbeddingModelRow {
  id: string;
  provider: string;
  model: string;
  dimension: number;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
export const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';
/** Upper bound on one embedding HTTP call; batches of chunks stay well under it on CPU. */
export const EMBEDDING_TIMEOUT_MS = 120_000;
/** Inputs per request; keeps request bodies small and lets the server batch on the GPU. */
export const EMBEDDING_BATCH_SIZE = 32;

export class EmbeddingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingError';
  }
}

function checkVectors(vectors: unknown, count: number, dimension: number, who: string): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new EmbeddingError(`${who} returned ${Array.isArray(vectors) ? vectors.length : 0} embeddings for ${count} inputs`);
  }
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== dimension) {
      throw new EmbeddingError(`${who} returned a ${Array.isArray(v) ? v.length : 0}-dimension vector; the registry expects ${dimension}`);
    }
  }
  return vectors as number[][];
}

async function inBatches(texts: string[], run: (batch: string[]) => Promise<number[][]>): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    out.push(...(await run(texts.slice(i, i + EMBEDDING_BATCH_SIZE))));
  }
  return out;
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  readonly modelId: string;
  readonly dimension: number;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(row: EmbeddingModelRow, options: { baseUrl?: string; fetchImpl?: FetchLike } = {}) {
    this.modelId = row.id;
    this.model = row.model;
    this.dimension = row.dimension;
    this.baseUrl = (options.baseUrl ?? DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? ((u, i) => fetch(u, i));
  }

  async embed(text: string): Promise<number[]> {
    return (await this.embedBatch([text]))[0]!;
  }

  embedBatch(texts: string[]): Promise<number[][]> {
    return inBatches(texts, async (batch) => {
      const res = await this.fetchImpl(`${this.baseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, input: batch }),
        signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
      });
      if (!res.ok) throw new EmbeddingError(`Ollama embedding failed with HTTP ${res.status}`);
      const data = (await res.json()) as { embeddings?: unknown };
      return checkVectors(data.embeddings, batch.length, this.dimension, 'Ollama');
    });
  }
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly modelId: string;
  readonly dimension: number;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly fetchImpl: FetchLike;

  constructor(row: EmbeddingModelRow, options: { apiKey?: string; url?: string; fetchImpl?: FetchLike } = {}) {
    if (!options.apiKey) throw new EmbeddingError('EMBEDDING_API_KEY is required for the openai embedding provider');
    this.modelId = row.id;
    this.model = row.model;
    this.dimension = row.dimension;
    this.apiKey = options.apiKey;
    this.url = options.url ?? OPENAI_EMBEDDINGS_URL;
    this.fetchImpl = options.fetchImpl ?? ((u, i) => fetch(u, i));
  }

  async embed(text: string): Promise<number[]> {
    return (await this.embedBatch([text]))[0]!;
  }

  embedBatch(texts: string[]): Promise<number[][]> {
    return inBatches(texts, async (batch) => {
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        // Only the text-embedding-3 family accepts `dimensions`; older models reject it.
        body: JSON.stringify({ model: this.model, input: batch, ...(supportsDimensions(this.model) ? { dimensions: this.dimension } : {}) }),
        signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
      });
      if (!res.ok) throw new EmbeddingError(`OpenAI embedding failed with HTTP ${res.status}`);
      const data = (await res.json()) as { data?: Array<{ embedding: number[]; index: number }> };
      const sorted = [...(data.data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      return checkVectors(sorted, batch.length, this.dimension, 'OpenAI');
    });
  }
}

/** OpenAI models that accept the `dimensions` request parameter. */
export function supportsDimensions(model: string): boolean {
  return model.startsWith('text-embedding-3');
}

/** Build the provider that produces vectors for a registry row. */
export function createEmbeddingProviderForModel(
  row: EmbeddingModelRow,
  env: Env = process.env,
  fetchImpl?: FetchLike,
): EmbeddingProvider {
  switch (row.provider) {
    case 'ollama':
      return new OllamaEmbeddingProvider(row, { baseUrl: env.OLLAMA_BASE_URL, fetchImpl });
    case 'openai':
      return new OpenAIEmbeddingProvider(row, { apiKey: env.EMBEDDING_API_KEY, fetchImpl });
    default:
      throw new EmbeddingError(`Embedding model ${row.id} has provider "${row.provider}", which cannot embed queries; re-index with a supported model`);
  }
}
