import { describe, expect, it } from 'vitest';

import {
  AnthropicProvider,
  type CallMetrics,
  type FetchLike,
  type LLMProvider,
  OllamaProvider,
  OpenAICompatibleProvider,
  ProviderHttpError,
  ProviderNetworkError,
  ProviderStreamError,
  type StreamEvent,
  frames,
} from '../providers';

const msgs = [{ role: 'user' as const, content: 'hi' }];
const noSleep = async () => {};

/** A response whose body arrives in the given byte chunks (to test framing across chunk boundaries). */
function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(body, { status });
}

/** Serves the responses in order and records each request body. */
function sequence(...responses: Array<() => Response>) {
  const bodies: Array<Record<string, unknown>> = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next();
  };
  return { bodies, fetchImpl };
}

async function collect(
  stream: AsyncGenerator<StreamEvent, void, undefined>,
): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const e of stream) events.push(e);
  return events;
}

function texts(events: StreamEvent[]): string[] {
  return events.flatMap((e) => (e.type === 'delta' ? [e.text] : []));
}

function done(events: StreamEvent[]) {
  const last = events.at(-1);
  if (last?.type !== 'done') throw new Error('stream did not end with done');
  return last.response;
}

describe('frames', () => {
  const read = async (chunks: string[], framing: 'ndjson' | 'sse') => {
    const out: string[] = [];
    for await (const f of frames(streamResponse(chunks).body!, framing))
      out.push(f);
    return out;
  };

  it('reassembles NDJSON lines split across chunks and skips blank lines', async () => {
    expect(
      await read(['{"a":', '1}\n\n{"b"', ':2}\r\n{"c":3}'], 'ndjson'),
    ).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it('keeps only SSE data payloads, ignoring event names and comments', async () => {
    expect(
      await read(
        ['event: ping\ndata: {"x":1}\n', '\n: comment\ndata:[DONE]\n'],
        'sse',
      ),
    ).toEqual(['{"x":1}', '[DONE]']);
  });

  it('decodes multi-byte characters split between chunks', async () => {
    const bytes = new TextEncoder().encode('{"t":"\u00e9"}\n');
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 7));
        c.enqueue(bytes.slice(7));
        c.close();
      },
    });
    const out: string[] = [];
    for await (const f of frames(body, 'ndjson')) out.push(f);
    expect(out).toEqual(['{"t":"\u00e9"}']);
  });
});

describe('OllamaProvider.chatStream', () => {
  const lines = [
    '{"model":"qwen","message":{"role":"assistant","content":"Sev"},"done":false}\n',
    '{"model":"qwen","message":{"role":"assistant","content":"erity 8"},"done":false}\n',
    '{"model":"qwen","message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":26,"eval_count":2}\n',
  ];

  it('yields deltas, then the full answer with token counts and time to first token', async () => {
    const { bodies, fetchImpl } = sequence(() => streamResponse(lines));
    const metrics: CallMetrics[] = [];
    const p = new OllamaProvider({
      model: 'qwen',
      baseUrl: 'http://ollama:11434',
      fetchImpl,
      onMetrics: (m) => metrics.push(m),
    });
    const events = await collect(p.chatStream(msgs));
    expect(texts(events)).toEqual(['Sev', 'erity 8']);
    expect(done(events)).toMatchObject({
      content: 'Severity 8',
      model: 'qwen',
      provider: 'ollama',
      inputTokens: 26,
      outputTokens: 2,
    });
    expect(bodies[0]).toMatchObject({ stream: true, model: 'qwen' });
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toMatchObject({
      ok: true,
      attempt: 1,
      inputTokens: 26,
      outputTokens: 2,
    });
    expect(metrics[0]!.timeToFirstTokenMs).toBeGreaterThanOrEqual(0);
    expect(metrics[0]!.timeToFirstTokenMs!).toBeLessThanOrEqual(
      metrics[0]!.latencyMs,
    );
  });

  it('sends think only when it is configured', async () => {
    const done = '{"message":{"content":"ok"},"done":true}\n';
    const { bodies, fetchImpl } = sequence(
      () => streamResponse([done]),
      () => streamResponse([done]),
    );
    await collect(
      new OllamaProvider({
        model: 'm',
        baseUrl: 'http://x',
        fetchImpl,
        think: false,
      }).chatStream(msgs),
    );
    await collect(
      new OllamaProvider({
        model: 'm',
        baseUrl: 'http://x',
        fetchImpl,
      }).chatStream(msgs),
    );
    expect(bodies[0]).toMatchObject({ think: false });
    expect(bodies[1]).not.toHaveProperty('think');
  });

  it('raises an error line from the server as a stream error', async () => {
    const { fetchImpl } = sequence(() =>
      streamResponse(['{"error":"model not found"}\n']),
    );
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    await expect(collect(p.chatStream(msgs))).rejects.toThrow(
      /model not found/,
    );
  });

  it('treats a stream that stops before done as a failure', async () => {
    const { fetchImpl } = sequence(() => streamResponse([lines[0]!]));
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
    });
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const e of p.chatStream(msgs))
          if (e.type === 'delta') seen.push(e.text);
      })(),
    ).rejects.toBeInstanceOf(ProviderStreamError);
    expect(seen).toEqual(['Sev']);
  });

  it('rejects malformed JSON lines', async () => {
    const { fetchImpl } = sequence(() => streamResponse(['not json\n']));
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
    });
    await expect(collect(p.chatStream(msgs))).rejects.toThrow(/malformed/);
  });
});

describe('retries', () => {
  it('retries a retryable HTTP error before any text, then streams', async () => {
    const { fetchImpl } = sequence(
      () => new Response('busy', { status: 503 }),
      () => streamResponse(['{"message":{"content":"ok"},"done":true}\n']),
    );
    const metrics: CallMetrics[] = [];
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
      onMetrics: (m) => metrics.push(m),
    });
    expect(done(await collect(p.chatStream(msgs))).content).toBe('ok');
    expect(metrics.map((m) => [m.attempt, m.ok])).toEqual([
      [1, false],
      [2, true],
    ]);
  });

  it('does not retry a client error', async () => {
    const { fetchImpl } = sequence(() => new Response('bad', { status: 400 }));
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    await expect(collect(p.chatStream(msgs))).rejects.toBeInstanceOf(
      ProviderHttpError,
    );
  });

  /** A body that sends `before` and then breaks like a reset connection. */
  const brokenBody = (before: string) => {
    const encoder = new TextEncoder();
    let sent = !before;
    // Pull-based so the text is read before the failure (an error in start() would drop queued chunks).
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(c) {
          if (!sent) {
            sent = true;
            c.enqueue(encoder.encode(before));
          } else {
            c.error(new TypeError('connection reset'));
          }
        },
      }),
    );
  };

  it('never retries once text was emitted, so no text is duplicated', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls++;
      return brokenBody('{"message":{"content":"partial"},"done":false}\n');
    };
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    await expect(collect(p.chatStream(msgs))).rejects.toBeInstanceOf(
      ProviderNetworkError,
    );
    expect(calls).toBe(1);
  });

  it('retries a connection that breaks before any text', async () => {
    const { fetchImpl } = sequence(
      () => brokenBody(''),
      () => streamResponse(['{"message":{"content":"ok"},"done":true}\n']),
    );
    const p = new OllamaProvider({
      model: 'm',
      baseUrl: 'http://x',
      fetchImpl,
      sleep: noSleep,
    });
    expect(done(await collect(p.chatStream(msgs))).content).toBe('ok');
  });
});

describe('OpenAICompatibleProvider.chatStream', () => {
  it('reads SSE deltas and the usage chunk, and asks for usage', async () => {
    const { bodies, fetchImpl } = sequence(() =>
      streamResponse([
        'data: {"model":"gpt","choices":[{"delta":{"role":"assistant"}}],"usage":null}\n\n',
        'data: {"model":"gpt","choices":[{"delta":{"content":"Hel"}}],"usage":null}\n\ndata: {"model":"gpt","choices":[{"delta":{"content":"lo"}}],"usage":null}\n\n',
        'data: {"model":"gpt","choices":[],"usage":{"prompt_tokens":9,"completion_tokens":2}}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const p = new OpenAICompatibleProvider({
      model: 'gpt',
      apiKey: 'k',
      fetchImpl,
    });
    const events = await collect(p.chatStream(msgs));
    expect(texts(events)).toEqual(['Hel', 'lo']);
    expect(done(events)).toMatchObject({
      content: 'Hello',
      inputTokens: 9,
      outputTokens: 2,
      provider: 'openai_compatible',
    });
    expect(bodies[0]).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
  });

  it('surfaces an error object sent inside the stream', async () => {
    const { fetchImpl } = sequence(() =>
      streamResponse(['data: {"error":{"message":"rate limited"}}\n\n']),
    );
    const p = new OpenAICompatibleProvider({
      model: 'm',
      apiKey: 'k',
      fetchImpl,
    });
    await expect(collect(p.chatStream(msgs))).rejects.toThrow(/rate limited/);
  });
});

describe('AnthropicProvider.chatStream', () => {
  const events = [
    'event: message_start\ndata: {"type":"message_start","message":{"model":"claude","usage":{"input_tokens":25,"output_tokens":1}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
    'event: ping\ndata: {"type": "ping"}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" there"}}\n\n',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":15}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ];

  it('reads text deltas, input tokens from message_start and output tokens from message_delta', async () => {
    const { bodies, fetchImpl } = sequence(() => streamResponse(events));
    const p = new AnthropicProvider({
      model: 'claude',
      apiKey: 'k',
      fetchImpl,
    });
    const out = await collect(
      p.chatStream([{ role: 'system', content: 'be brief' }, ...msgs]),
    );
    expect(texts(out)).toEqual(['Hello', ' there']);
    expect(done(out)).toMatchObject({
      content: 'Hello there',
      model: 'claude',
      inputTokens: 25,
      outputTokens: 15,
      provider: 'anthropic',
    });
    expect(bodies[0]).toMatchObject({
      stream: true,
      system: 'be brief',
      messages: msgs,
    });
  });

  it('raises an error event', async () => {
    const { fetchImpl } = sequence(() =>
      streamResponse([
        'event: error\ndata: {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}\n\n',
      ]),
    );
    const p: LLMProvider = new AnthropicProvider({
      model: 'm',
      apiKey: 'k',
      fetchImpl,
    });
    await expect(collect(p.chatStream(msgs))).rejects.toThrow(/Overloaded/);
  });
});
