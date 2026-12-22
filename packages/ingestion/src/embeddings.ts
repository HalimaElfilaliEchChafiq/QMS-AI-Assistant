/**
 * Embedding providers.
 *
 * The provider used for a query or for ingestion is always built from a row
 * of public.embedding_models (the registry), never from the chat LLM mode:
 * vectors and queries therefore always come from the same model
 * (docs/adr/0003-embedding-registry.md). Keys are read from the server
 * environment only (EMBEDDING_API_KEY), with no fallback to other keys.
 */

/**
 * Queries and documents are embedded through separate methods because some
 * models (nomic-embed-text) need a different task prefix for each; a question
 * embedded as a passage lands in the wrong region of the space.
 */
export interface EmbeddingProvider {
  /** Registry id (public.embedding_models.id) of the model that produces the vectors. */
  readonly modelId: string;
  readonly dimension: number;
  embedQuery(text: string): Promise<number[]>;
  embedDocuments(texts: string[]): Promise<number[][]>;
}

export interface EmbeddingModelRow {
  id: string;
  provider: string;
  model: string;
  dimension: number;
  /** Task prefixes from the registry (empty when the model needs none). */
  query_prefix?: string;
  document_prefix?: string;
}

/** Columns every caller must read from public.embedding_models to build a provider. */
export const EMBEDDING_MODEL_COLUMNS =
  'id, provider, model, dimension, query_prefix, document_prefix';

/**
 * Shared query/document logic: prefixes from the registry row, then one
 * batched call to the backend.
 */
abstract class PrefixedProvider implements EmbeddingProvider {
  readonly modelId: string;
  readonly dimension: number;
  private readonly queryPrefix: string;
  private readonly documentPrefix: string;

  protected constructor(row: EmbeddingModelRow) {
    this.modelId = row.id;
    this.dimension = row.dimension;
    this.queryPrefix = row.query_prefix ?? '';
    this.documentPrefix = row.document_prefix ?? '';
  }

  async embedQuery(text: string): Promise<number[]> {
    return (
      await inBatches([`${this.queryPrefix}${text}`], (b) => this.embedRaw(b))
    )[0]!;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return inBatches(
      texts.map((t) => `${this.documentPrefix}${t}`),
      (b) => this.embedRaw(b),
    );
  }

  /** One backend call for at most EMBEDDING_BATCH_SIZE already-prefixed inputs. */
  protected abstract embedRaw(batch: string[]): Promise<number[][]>;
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

function checkVectors(
  vectors: unknown,
  count: number,
  dimension: number,
  who: string,
): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new EmbeddingError(
      `${who} returned ${Array.isArray(vectors) ? vectors.length : 0} embeddings for ${count} inputs`,
    );
  }
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== dimension) {
      throw new EmbeddingError(
        `${who} returned a ${Array.isArray(v) ? v.length : 0}-dimension vector; the registry expects ${dimension}`,
      );
    }
  }
  return vectors as number[][];
}

async function inBatches(
  texts: string[],
  run: (batch: string[]) => Promise<number[][]>,
): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    out.push(...(await run(texts.slice(i, i + EMBEDDING_BATCH_SIZE))));
  }
  return out;
}

/**
 * Where Ollama runs the embedding model. 'cpu' keeps it off the GPU
 * (num_gpu 0): on the 8 GB laptop GPU that frees about 765 MiB for the LLM
 * and the reranker, and a short query embeds as fast on the CPU (p50 52 ms vs
 * 51 ms, reports/vram/); bulk indexing is about 3.4 times slower. 'gpu' lets
 * Ollama place it, which is faster for a large re-index.
 */
export type EmbeddingDevice = 'cpu' | 'gpu';
export const DEFAULT_EMBEDDING_DEVICE: EmbeddingDevice = 'cpu';

export function embeddingDeviceFromEnv(env: Env): EmbeddingDevice {
  const value = env.EMBEDDING_DEVICE?.trim().toLowerCase();
  if (!value) return DEFAULT_EMBEDDING_DEVICE;
  if (value === 'cpu' || value === 'gpu') return value;
  throw new EmbeddingError(
    `EMBEDDING_DEVICE must be "cpu" or "gpu", got "${env.EMBEDDING_DEVICE}"`,
  );
}

export class OllamaEmbeddingProvider extends PrefixedProvider {
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly device: EmbeddingDevice;

  /** `device` defaults to 'gpu' (Ollama's own placement), as in the bake-off; the app reads EMBEDDING_DEVICE. */
  constructor(
    row: EmbeddingModelRow,
    options: {
      baseUrl?: string;
      fetchImpl?: FetchLike;
      device?: EmbeddingDevice;
    } = {},
  ) {
    super(row);
    this.model = row.model;
    this.baseUrl = (options.baseUrl ?? DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? ((u, i) => fetch(u, i));
    this.device = options.device ?? 'gpu';
  }

  protected async embedRaw(batch: string[]): Promise<number[][]> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Every caller must send the same options: Ollama reloads a model whose options change.
      body: JSON.stringify({
        model: this.model,
        input: batch,
        ...(this.device === 'cpu' ? { options: { num_gpu: 0 } } : {}),
      }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });
    if (!res.ok)
      throw new EmbeddingError(
        `Ollama embedding failed with HTTP ${res.status}`,
      );
    const data = (await res.json()) as { embeddings?: unknown };
    return checkVectors(
      data.embeddings,
      batch.length,
      this.dimension,
      'Ollama',
    );
  }
}

export class OpenAIEmbeddingProvider extends PrefixedProvider {
  private readonly model: string;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly fetchImpl: FetchLike;

  constructor(
    row: EmbeddingModelRow,
    options: { apiKey?: string; url?: string; fetchImpl?: FetchLike } = {},
  ) {
    super(row);
    if (!options.apiKey)
      throw new EmbeddingError(
        'EMBEDDING_API_KEY is required for the openai embedding provider',
      );
    this.model = row.model;
    this.apiKey = options.apiKey;
    this.url = options.url ?? OPENAI_EMBEDDINGS_URL;
    this.fetchImpl = options.fetchImpl ?? ((u, i) => fetch(u, i));
  }

  protected async embedRaw(batch: string[]): Promise<number[][]> {
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      // Only the text-embedding-3 family accepts `dimensions`; older models reject it.
      body: JSON.stringify({
        model: this.model,
        input: batch,
        ...(supportsDimensions(this.model)
          ? { dimensions: this.dimension }
          : {}),
      }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });
    if (!res.ok)
      throw new EmbeddingError(
        `OpenAI embedding failed with HTTP ${res.status}`,
      );
    const data = (await res.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
    };
    const sorted = [...(data.data ?? [])]
      .sort((a, b) => a.index - b.index)
      .map((d) => d.embedding);
    return checkVectors(sorted, batch.length, this.dimension, 'OpenAI');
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
      return new OllamaEmbeddingProvider(row, {
        baseUrl: env.OLLAMA_BASE_URL,
        fetchImpl,
        device: embeddingDeviceFromEnv(env),
      });
    case 'openai':
      return new OpenAIEmbeddingProvider(row, {
        apiKey: env.EMBEDDING_API_KEY,
        fetchImpl,
      });
    default:
      throw new EmbeddingError(
        `Embedding model ${row.id} has provider "${row.provider}", which cannot embed queries; re-index with a supported model`,
      );
  }
}
