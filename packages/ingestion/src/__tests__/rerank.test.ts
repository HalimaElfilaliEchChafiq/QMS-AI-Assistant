import { describe, expect, it } from 'vitest';

import {
  HttpReranker,
  RerankError,
  orderByScore,
  rerankerFromEnv,
} from '../rerank';

function service(
  handler: (body: { query: string; documents: string[] }) => Response,
) {
  const calls: Array<{
    url: string;
    body: { query: string; documents: string[] };
  }> = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as {
      query: string;
      documents: string[];
    };
    calls.push({ url, body });
    return handler(body);
  };
  return { calls, fetchImpl };
}

describe('HttpReranker', () => {
  it('maps sorted service results back to input order and records the model name', async () => {
    const { calls, fetchImpl } = service(() =>
      Response.json({
        model: 'BAAI/bge-reranker-v2-m3',
        results: [
          { index: 2, score: 5 },
          { index: 0, score: 1 },
          { index: 1, score: -3 },
        ],
      }),
    );
    const reranker = new HttpReranker({
      baseUrl: 'http://rerank:8090/',
      fetchImpl,
    });
    expect(await reranker.score('gauge', ['a', 'b', 'c'])).toEqual([1, -3, 5]);
    expect(calls[0]!.url).toBe('http://rerank:8090/rerank');
    expect(calls[0]!.body).toEqual({
      query: 'gauge',
      documents: ['a', 'b', 'c'],
    });
    expect(reranker.name).toBe('BAAI/bge-reranker-v2-m3');
  });

  it('does not call the service for an empty list', async () => {
    const { calls, fetchImpl } = service(() => Response.json({}));
    expect(await new HttpReranker({ fetchImpl }).score('q', [])).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['an HTTP error', () => new Response('boom', { status: 500 }), /HTTP 500/],
    [
      'a missing result',
      () => Response.json({ results: [{ index: 0, score: 1 }] }),
      /incomplete/,
    ],
    [
      'an out-of-range index',
      () =>
        Response.json({
          results: [
            { index: 0, score: 1 },
            { index: 5, score: 2 },
          ],
        }),
      /incomplete/,
    ],
    [
      'a non-numeric score',
      () =>
        Response.json({
          results: [
            { index: 0, score: 1 },
            { index: 1, score: null },
          ],
        }),
      /incomplete/,
    ],
  ])(
    'rejects %s without echoing the response body',
    async (_name, handler, message) => {
      const error = await new HttpReranker({
        fetchImpl: service(handler).fetchImpl,
      })
        .score('q', ['a', 'b'])
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RerankError);
      expect(String(error)).toMatch(message);
      expect(String(error)).not.toContain('boom');
    },
  );
});

describe('orderByScore', () => {
  it('sorts descending and keeps ties in input order', () => {
    expect(orderByScore([0.1, 0.9, 0.5])).toEqual([1, 2, 0]);
    expect(orderByScore([1, 1, 1])).toEqual([0, 1, 2]);
    expect(orderByScore([])).toEqual([]);
  });

  it('returns a permutation (property)', () => {
    for (let n = 0; n < 30; n++) {
      const scores = Array.from({ length: n }, (_, i) => Math.sin(i * 7.3));
      expect([...orderByScore(scores)].sort((a, b) => a - b)).toEqual(
        scores.map((_, i) => i),
      );
    }
  });
});

describe('rerankerFromEnv', () => {
  it('is off unless RERANK_URL is set', () => {
    expect(rerankerFromEnv({})).toBeNull();
    expect(
      rerankerFromEnv({ RERANK_URL: 'http://127.0.0.1:8090' }),
    ).toBeInstanceOf(HttpReranker);
  });
});
