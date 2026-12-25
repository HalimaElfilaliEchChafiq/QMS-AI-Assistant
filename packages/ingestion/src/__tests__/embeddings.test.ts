import { describe, expect, it } from 'vitest';

import {
  EMBEDDING_BATCH_SIZE,
  EmbeddingError,
  type EmbeddingModelRow,
  OllamaEmbeddingProvider,
  OpenAIEmbeddingProvider,
  createEmbeddingProviderForModel,
  embeddingDeviceFromEnv,
} from '../embeddings';

const DIM = 4;
const ollamaRow: EmbeddingModelRow = {
  id: 'ollama/test',
  provider: 'ollama',
  model: 'test-embed',
  dimension: DIM,
};
const openaiRow: EmbeddingModelRow = {
  id: 'openai/test',
  provider: 'openai',
  model: 'text-embedding-3-small',
  dimension: DIM,
};

const vec = (seed: number) =>
  Array.from({ length: DIM }, (_, i) => seed + i / 10);

function fakeFetch(
  handler: (
    url: string,
    body: Record<string, unknown>,
    init: RequestInit,
  ) => Response,
) {
  const calls: Array<{
    url: string;
    body: Record<string, unknown>;
    init: RequestInit;
  }> = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, body, init });
    return handler(url, body, init);
  };
  return { calls, fetchImpl };
}

describe('task prefixes from the registry', () => {
  const prefixedRow: EmbeddingModelRow = {
    ...ollamaRow,
    query_prefix: 'search_query: ',
    document_prefix: 'search_document: ',
  };
  const echo = () =>
    fakeFetch((_u, body) =>
      Response.json({ embeddings: (body.input as string[]).map(() => vec(0)) }),
    );

  it('prefixes queries and documents differently (nomic-embed-text needs both)', async () => {
    const { calls, fetchImpl } = echo();
    const provider = new OllamaEmbeddingProvider(prefixedRow, { fetchImpl });
    await provider.embedQuery('gauge R&R');
    await provider.embedDocuments(['A gauge study', 'Calibration']);
    expect(calls[0]!.body.input).toEqual(['search_query: gauge R&R']);
    expect(calls[1]!.body.input).toEqual([
      'search_document: A gauge study',
      'search_document: Calibration',
    ]);
  });

  it('sends text unchanged when the registry row has no prefixes', async () => {
    const { calls, fetchImpl } = echo();
    await new OllamaEmbeddingProvider(ollamaRow, { fetchImpl }).embedQuery(
      'gauge R&R',
    );
    expect(calls[0]!.body.input).toEqual(['gauge R&R']);
  });

  it('applies the prefixes for the OpenAI provider too', async () => {
    const { calls, fetchImpl } = fakeFetch(() =>
      Response.json({ data: [{ index: 0, embedding: vec(0) }] }),
    );
    await new OpenAIEmbeddingProvider(
      { ...openaiRow, query_prefix: 'q: ' },
      { apiKey: 'k', fetchImpl },
    ).embedQuery('x');
    expect(calls[0]!.body.input).toEqual(['q: x']);
  });
});

describe('OllamaEmbeddingProvider', () => {
  it('posts batches to /api/embed with the registry model and keeps input order', async () => {
    const { calls, fetchImpl } = fakeFetch((_u, body) =>
      Response.json({
        embeddings: (body.input as string[]).map((t) => vec(Number(t))),
      }),
    );
    const provider = new OllamaEmbeddingProvider(ollamaRow, {
      baseUrl: 'http://ollama:11434/',
      fetchImpl,
    });
    const texts = Array.from({ length: EMBEDDING_BATCH_SIZE * 2 + 3 }, (_, i) =>
      String(i),
    );
    const out = await provider.embedDocuments(texts);

    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).toBe('http://ollama:11434/api/embed');
    expect(calls[0]!.body.model).toBe('test-embed');
    expect(calls.map((c) => (c.body.input as string[]).length)).toEqual([
      EMBEDDING_BATCH_SIZE,
      EMBEDDING_BATCH_SIZE,
      3,
    ]);
    expect(out.map((v) => v[0])).toEqual(texts.map(Number));
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps the model off the GPU only when asked (num_gpu 0), and sends no options otherwise', async () => {
    const reply = () =>
      fakeFetch((_u, body) =>
        Response.json({
          embeddings: (body.input as string[]).map(() => vec(0)),
        }),
      );
    const cpu = reply();
    await new OllamaEmbeddingProvider(ollamaRow, {
      fetchImpl: cpu.fetchImpl,
      device: 'cpu',
    }).embedQuery('q');
    expect(cpu.calls[0]!.body.options).toEqual({ num_gpu: 0 });
    const gpu = reply();
    await new OllamaEmbeddingProvider(ollamaRow, {
      fetchImpl: gpu.fetchImpl,
    }).embedQuery('q');
    expect(gpu.calls[0]!.body).not.toHaveProperty('options');
  });

  it('reads EMBEDDING_DEVICE, defaults to cpu and rejects anything else', async () => {
    expect(embeddingDeviceFromEnv({})).toBe('cpu');
    expect(embeddingDeviceFromEnv({ EMBEDDING_DEVICE: ' GPU ' })).toBe('gpu');
    expect(() => embeddingDeviceFromEnv({ EMBEDDING_DEVICE: 'tpu' })).toThrow(
      EmbeddingError,
    );
    const { calls, fetchImpl } = fakeFetch((_u, body) =>
      Response.json({ embeddings: (body.input as string[]).map(() => vec(0)) }),
    );
    await createEmbeddingProviderForModel(ollamaRow, {}, fetchImpl).embedQuery(
      'q',
    );
    expect(calls[0]!.body.options).toEqual({ num_gpu: 0 });
  });

  it('exposes the registry id and dimension', () => {
    const provider = new OllamaEmbeddingProvider(ollamaRow);
    expect(provider.modelId).toBe('ollama/test');
    expect(provider.dimension).toBe(DIM);
  });

  it('rejects vectors whose dimension differs from the registry', async () => {
    const { fetchImpl } = fakeFetch(() =>
      Response.json({ embeddings: [[1, 2, 3]] }),
    );
    await expect(
      new OllamaEmbeddingProvider(ollamaRow, { fetchImpl }).embedQuery('x'),
    ).rejects.toThrow(/3-dimension vector; the registry expects 4/);
  });

  it('rejects a response with the wrong number of vectors', async () => {
    const { fetchImpl } = fakeFetch(() =>
      Response.json({ embeddings: [vec(1)] }),
    );
    await expect(
      new OllamaEmbeddingProvider(ollamaRow, { fetchImpl }).embedDocuments([
        'a',
        'b',
      ]),
    ).rejects.toThrow(/1 embeddings for 2 inputs/);
  });

  it('reports HTTP errors without the response body', async () => {
    const { fetchImpl } = fakeFetch(
      () =>
        new Response('model "x" not found, internal path /root/.ollama', {
          status: 404,
        }),
    );
    const error = await new OllamaEmbeddingProvider(ollamaRow, { fetchImpl })
      .embedQuery('x')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmbeddingError);
    expect((error as Error).message).toBe(
      'Ollama embedding failed with HTTP 404',
    );
  });
});

describe('OpenAIEmbeddingProvider', () => {
  it('requires a dedicated key', () => {
    expect(() => new OpenAIEmbeddingProvider(openaiRow, {})).toThrow(
      /EMBEDDING_API_KEY/,
    );
  });

  it('sends the registry dimension and reorders results by index', async () => {
    const { calls, fetchImpl } = fakeFetch(() =>
      Response.json({
        data: [
          { index: 1, embedding: vec(2) },
          { index: 0, embedding: vec(1) },
        ],
      }),
    );
    const provider = new OpenAIEmbeddingProvider(openaiRow, {
      apiKey: 'sk-embed',
      fetchImpl,
    });
    const out = await provider.embedDocuments(['a', 'b']);

    expect(out.map((v) => v[0])).toEqual([1, 2]);
    expect(calls[0]!.body).toMatchObject({
      model: 'text-embedding-3-small',
      dimensions: DIM,
      input: ['a', 'b'],
    });
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe('Bearer sk-embed');
  });
});

describe('createEmbeddingProviderForModel', () => {
  it('builds the provider named by the registry row', () => {
    expect(createEmbeddingProviderForModel(ollamaRow, {})).toBeInstanceOf(
      OllamaEmbeddingProvider,
    );
    expect(
      createEmbeddingProviderForModel(openaiRow, { EMBEDDING_API_KEY: 'k' }),
    ).toBeInstanceOf(OpenAIEmbeddingProvider);
  });

  it('never falls back to the chat key for embeddings', () => {
    expect(() =>
      createEmbeddingProviderForModel(openaiRow, { LLM_API_KEY: 'chat-key' }),
    ).toThrow(/EMBEDDING_API_KEY/);
  });

  it('refuses rows that cannot embed queries, such as vectors of unknown origin', () => {
    expect(() =>
      createEmbeddingProviderForModel(
        {
          id: 'unregistered/unknown-768',
          provider: 'unregistered',
          model: 'unknown',
          dimension: 768,
        },
        {},
      ),
    ).toThrow(/cannot embed queries/);
  });
});
