import { describe, expect, it, vi } from 'vitest';

import {
  AnthropicProvider,
  type CallMetrics,
  type FetchLike,
  OllamaProvider,
  OpenAICompatibleProvider,
  ProviderHttpError,
  ProviderNetworkError,
  createProvider,
  parseJsonAnswer,
  providerSettingsFromEnv,
} from '../providers';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });
}

function recordingFetch(...responses: Response[]) {
  const calls: Array<{
    url: string;
    init: RequestInit;
    body: Record<string, unknown>;
  }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      init,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    const next = responses.shift();
    if (!next) throw new Error('unexpected extra call');
    return next;
  };
  return { calls, fetchImpl };
}

const noSleep = () => Promise.resolve();
const msgs = [
  { role: 'system' as const, content: 'You are a QMS assistant.' },
  { role: 'user' as const, content: 'Ping' },
];

describe('OllamaProvider', () => {
  it('posts to /api/chat and maps tokens', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse({
        message: { content: 'pong' },
        model: 'qwen',
        prompt_eval_count: 5,
        eval_count: 2,
      }),
    );
    const p = new OllamaProvider({
      model: 'qwen',
      baseUrl: 'http://ollama:11434/',
      fetchImpl,
    });
    const out = await p.chat(msgs, { maxTokens: 10 });
    expect(calls[0]!.url).toBe('http://ollama:11434/api/chat');
    expect(calls[0]!.body).toMatchObject({
      model: 'qwen',
      stream: false,
      options: { num_predict: 10 },
    });
    expect(out).toMatchObject({
      content: 'pong',
      provider: 'ollama',
      inputTokens: 5,
      outputTokens: 2,
    });
  });

  it('passes a JSON schema through the format field', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse({ message: { content: '{}' } }),
    );
    const schema = { type: 'object' };
    await new OllamaProvider({
      model: 'm',
      baseUrl: 'http://localhost:11434',
      fetchImpl,
    }).chat(msgs, { jsonSchema: schema });
    expect(calls[0]!.body.format).toEqual(schema);
  });

  it('throws when the reply has no content', async () => {
    const { fetchImpl } = recordingFetch(jsonResponse({}));
    await expect(
      new OllamaProvider({ model: 'm', baseUrl: 'http://x', fetchImpl }).chat(
        msgs,
      ),
    ).rejects.toThrow(/no message/);
  });
});

describe('OpenAICompatibleProvider', () => {
  it('uses the configured base URL and bearer key, never the key prefix', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse({
        choices: [{ message: { content: 'ok' } }],
        usage: { prompt_tokens: 3, completion_tokens: 1 },
      }),
    );
    const p = new OpenAICompatibleProvider({
      model: 'llama',
      apiKey: 'gsk_abc',
      baseUrl: 'https://example.test/v1',
      fetchImpl,
    });
    const out = await p.chat(msgs, { jsonSchema: { type: 'object' } });
    expect(calls[0]!.url).toBe('https://example.test/v1/chat/completions');
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe('Bearer gsk_abc');
    expect(calls[0]!.body.response_format).toMatchObject({
      type: 'json_schema',
    });
    expect(out).toMatchObject({
      content: 'ok',
      inputTokens: 3,
      outputTokens: 1,
    });
  });

  it('defaults to the OpenAI endpoint', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse({ choices: [{ message: { content: 'ok' } }] }),
    );
    await new OpenAICompatibleProvider({
      model: 'm',
      apiKey: 'k',
      fetchImpl,
    }).chat(msgs);
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('requires an API key', () => {
    expect(
      () => new OpenAICompatibleProvider({ model: 'm', apiKey: '' }),
    ).toThrow(/LLM_API_KEY/);
  });

  it('throws when there are no choices', async () => {
    const { fetchImpl } = recordingFetch(jsonResponse({ choices: [] }));
    await expect(
      new OpenAICompatibleProvider({ model: 'm', apiKey: 'k', fetchImpl }).chat(
        msgs,
      ),
    ).rejects.toThrow(/no choices/);
  });
});

describe('AnthropicProvider', () => {
  it('moves system messages to the system field and sends the version header', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse({
        content: [{ type: 'text', text: 'hi' }],
        model: 'claude',
        usage: { input_tokens: 7, output_tokens: 1 },
      }),
    );
    const out = await new AnthropicProvider({
      model: 'claude',
      apiKey: 'k',
      fetchImpl,
    }).chat(msgs);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(headers['x-api-key']).toBe('k');
    expect(calls[0]!.body.system).toBe('You are a QMS assistant.');
    expect(calls[0]!.body.messages).toEqual([
      { role: 'user', content: 'Ping' },
    ]);
    expect(calls[0]!.body.max_tokens).toBe(1024);
    expect(out).toMatchObject({
      content: 'hi',
      provider: 'anthropic',
      inputTokens: 7,
    });
  });

  it('adds the JSON schema instruction to the system prompt', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse({ content: [{ type: 'text', text: '{}' }] }),
    );
    await new AnthropicProvider({ model: 'c', apiKey: 'k', fetchImpl }).chat(
      [{ role: 'user', content: 'x' }],
      { jsonSchema: { type: 'object' } },
    );
    expect(String(calls[0]!.body.system)).toContain('JSON schema');
  });

  it('throws on an empty reply', async () => {
    const { fetchImpl } = recordingFetch(jsonResponse({ content: [] }));
    await expect(
      new AnthropicProvider({ model: 'c', apiKey: 'k', fetchImpl }).chat(msgs),
    ).rejects.toThrow(/no text/);
  });
});

describe('retries and metrics', () => {
  it('retries retryable HTTP errors and reports each attempt', async () => {
    const metrics: CallMetrics[] = [];
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse('busy', 503),
      jsonResponse({ message: { content: 'ok' } }),
    );
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
      onMetrics: (m) => metrics.push(m),
    });
    await expect(p.chat(msgs)).resolves.toMatchObject({ content: 'ok' });
    expect(calls).toHaveLength(2);
    expect(metrics.map((m) => [m.attempt, m.ok])).toEqual([
      [1, false],
      [2, true],
    ]);
  });

  it('does not retry client errors', async () => {
    const { calls, fetchImpl } = recordingFetch(jsonResponse('bad', 400));
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    await expect(p.chat(msgs)).rejects.toBeInstanceOf(ProviderHttpError);
    expect(calls).toHaveLength(1);
  });

  it('gives up after maxRetries', async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse('', 500),
      jsonResponse('', 500),
      jsonResponse('', 500),
    );
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep,
      maxRetries: 2,
    });
    await expect(p.chat(msgs)).rejects.toThrow(/HTTP 500/);
    expect(calls).toHaveLength(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([250, 500]);
  });

  it('retries a failed connection as a ProviderNetworkError', async () => {
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      return jsonResponse({ message: { content: 'ok' } });
    };
    await expect(
      new OllamaProvider({
        model: 'm',
        baseUrl: 'http://x',
        fetchImpl,
        sleep: noSleep,
      }).chat(msgs),
    ).resolves.toMatchObject({ content: 'ok' });
  });

  it('never puts the upstream response body in the error message', async () => {
    const { fetchImpl } = recordingFetch(
      jsonResponse('{"error":"secret upstream detail sk-123"}', 401),
    );
    const error = await new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    })
      .chat(msgs)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).message).toBe(
      'ollama request failed with HTTP 401',
    );
    expect((error as ProviderHttpError).detail).toContain(
      'secret upstream detail',
    );
  });

  it('aborts a request that exceeds the timeout and reports it as timed out', async () => {
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl: hanging,
      sleep: noSleep,
      timeoutMs: 20,
      maxRetries: 0,
    });
    const error = await p.chat(msgs).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderNetworkError);
    expect((error as ProviderNetworkError).timedOut).toBe(true);
  });

  it('does not retry when the caller aborted', async () => {
    const controller = new AbortController();
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n++;
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    };
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    await expect(p.chat(msgs, { signal: controller.signal })).rejects.toThrow();
    expect(n).toBe(1);
  });

  it('does not retry programming errors such as a malformed JSON body', async () => {
    const { calls, fetchImpl } = recordingFetch(
      jsonResponse('not json'),
      jsonResponse({ message: { content: 'ok' } }),
    );
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    await expect(p.chat(msgs)).rejects.toBeInstanceOf(SyntaxError);
    expect(calls).toHaveLength(1);
  });

  it('requires a model', () => {
    expect(
      () => new OllamaProvider({ model: '', baseUrl: 'http://x' }),
    ).toThrow(/model/);
  });
});

describe('createProvider / providerSettingsFromEnv', () => {
  it('selects the provider by configuration', () => {
    expect(
      createProvider({ provider: 'ollama', model: 'm', baseUrl: 'http://x' })
        .name,
    ).toBe('ollama');
    expect(
      createProvider({ provider: 'anthropic', model: 'm', apiKey: 'k' }).name,
    ).toBe('anthropic');
    expect(
      createProvider({
        provider: 'openai_compatible',
        model: 'm',
        apiKey: 'gsk_x',
      }).name,
    ).toBe('openai_compatible');
  });

  it('requires a base URL for ollama', () => {
    expect(() => createProvider({ provider: 'ollama', model: 'm' })).toThrow(
      /OLLAMA_BASE_URL/,
    );
  });

  it('reads settings from the environment, with one key variable per vendor', () => {
    expect(providerSettingsFromEnv({ LLM_MODEL: 'qwen' })).toEqual({
      provider: 'ollama',
      model: 'qwen',
      baseUrl: 'http://127.0.0.1:11434',
      think: false,
    });
    expect(
      providerSettingsFromEnv({
        LLM_PROVIDER: 'anthropic',
        LLM_MODEL: 'c',
        ANTHROPIC_API_KEY: 'k',
        LLM_API_KEY: 'not-this',
      }),
    ).toEqual({
      provider: 'anthropic',
      model: 'c',
      apiKey: 'k',
      baseUrl: 'https://api.anthropic.com',
    });
    expect(
      providerSettingsFromEnv({
        LLM_PROVIDER: 'openai',
        LLM_MODEL: 'g',
        OPENAI_API_KEY: 'sk',
      }),
    ).toMatchObject({ apiKey: 'sk', baseUrl: 'https://api.openai.com/v1' });
  });

  it('rejects unknown providers, a missing model and a missing vendor key', () => {
    expect(() =>
      providerSettingsFromEnv({ LLM_PROVIDER: 'groq', LLM_MODEL: 'x' }),
    ).toThrow(/LLM_PROVIDER/);
    expect(() => providerSettingsFromEnv({})).toThrow(/LLM_MODEL/);
    expect(() =>
      providerSettingsFromEnv({
        LLM_PROVIDER: 'anthropic',
        LLM_MODEL: 'c',
        LLM_API_KEY: 'k',
      }),
    ).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('parseJsonAnswer', () => {
  it('parses bare and fenced JSON', () => {
    expect(parseJsonAnswer('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonAnswer('Here:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
  });
  it('throws on invalid JSON', () => {
    expect(() => parseJsonAnswer('not json')).toThrow();
  });
});

describe('ollamaThinkFromEnv', () => {
  it('defaults to off, the setting every bake-off used', async () => {
    const { ollamaThinkFromEnv } = await import('../providers');
    expect(ollamaThinkFromEnv({})).toBe(false);
    expect(ollamaThinkFromEnv({ OLLAMA_THINK: 'ON' })).toBe(true);
    expect(ollamaThinkFromEnv({ OLLAMA_THINK: 'default' })).toBeUndefined();
    expect(() => ollamaThinkFromEnv({ OLLAMA_THINK: 'maybe' })).toThrow(
      /on, off or default/,
    );
  });

  it('sends think: false to Ollama when built from the environment', async () => {
    const { createProvider, providerSettingsFromEnv } = await import(
      '../providers'
    );
    const bodies: unknown[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          message: { content: 'ok' },
          prompt_eval_count: 1,
          eval_count: 1,
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const settings = providerSettingsFromEnv({ LLM_MODEL: 'gemma4:e4b' });
    await createProvider(settings, { fetchImpl }).chat([
      { role: 'user', content: 'hi' },
    ]);
    expect(bodies[0]).toMatchObject({ model: 'gemma4:e4b', think: false });
  });
});
