/**
 * Cross-encoder reranking client (services/reranker).
 *
 * The reranker only re-orders passages the caller already retrieved under
 * row-level security; it never widens what a user can see.
 */

export interface Reranker {
  /** Model name reported by the service, for logs and reports. */
  readonly name: string;
  /** One relevance score per passage, in input order. */
  score(query: string, passages: string[]): Promise<number[]>;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_RERANK_URL = 'http://127.0.0.1:8090';
/** Upper bound on one rerank call (50 passages take about 100 ms on the GPU, a few seconds on CPU). */
export const RERANK_TIMEOUT_MS = 15_000;

export class RerankError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RerankError';
  }
}

interface RerankResponse {
  model?: string;
  results?: Array<{ index: number; score: number }>;
}

export class HttpReranker implements Reranker {
  name = 'reranker';
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: { baseUrl?: string; fetchImpl?: FetchLike } = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_RERANK_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? ((u, i) => fetch(u, i));
  }

  async score(query: string, passages: string[]): Promise<number[]> {
    if (passages.length === 0) return [];
    const res = await this.fetchImpl(`${this.baseUrl}/rerank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, documents: passages }),
      signal: AbortSignal.timeout(RERANK_TIMEOUT_MS),
    });
    if (!res.ok)
      throw new RerankError(`Reranker failed with HTTP ${res.status}`);
    const data = (await res.json()) as RerankResponse;
    if (data.model) this.name = data.model;
    const scores = new Array<number>(passages.length).fill(Number.NaN);
    for (const r of data.results ?? []) {
      if (
        Number.isInteger(r.index) &&
        r.index >= 0 &&
        r.index < passages.length
      )
        scores[r.index] = r.score;
    }
    if (scores.some((s) => !Number.isFinite(s)))
      throw new RerankError(
        'Reranker returned an incomplete or invalid result',
      );
    return scores;
  }
}

/** Reranker from the server environment (RERANK_URL); null when reranking is not configured. */
export function rerankerFromEnv(
  env: Record<string, string | undefined> = process.env,
): Reranker | null {
  return env.RERANK_URL ? new HttpReranker({ baseUrl: env.RERANK_URL }) : null;
}

/**
 * Indexes of `scores` from highest to lowest; ties keep the original order,
 * so an uninformative reranker leaves the first-stage ranking unchanged.
 */
export function orderByScore(scores: number[]): number[] {
  return scores
    .map((_, i) => i)
    .sort((a, b) => scores[b]! - scores[a]! || a - b);
}
