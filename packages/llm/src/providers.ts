/**
 * LLM provider abstraction (finding A.1.4).
 *
 * The provider is selected explicitly by configuration (LLM_PROVIDER), never
 * by sniffing the API-key prefix. Every provider supports plain chat,
 * JSON-schema structured output, bounded retries and latency/token logging.
 *
 * API shapes verified on 2026-12-21:
 *  - Ollama /api/chat with `format` = JSON schema (structured outputs).
 *  - OpenAI-compatible /chat/completions with response_format json_schema.
 *  - Anthropic /v1/messages, header anthropic-version 2023-06-01.
 *
 * Streaming wire formats verified on 2026-12-22 against the official docs:
 *  - Ollama: NDJSON, one `{message: {content}, done}` object per line; the
 *    final line has `done: true`, `prompt_eval_count` and `eval_count`.
 *  - OpenAI-compatible: SSE `data:` lines with `choices[0].delta.content`,
 *    ended by `data: [DONE]`; `stream_options.include_usage` adds a last
 *    chunk with `usage` and empty `choices`.
 *  - Anthropic: SSE events `message_start` (usage.input_tokens),
 *    `content_block_delta` (delta.text_delta), `message_delta`
 *    (cumulative usage.output_tokens), `message_stop`, `ping`, `error`.
 */

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  /** JSON schema the answer must follow. */
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface ChatResponse {
  content: string;
  model: string;
  provider: ProviderName;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
}

export type ProviderName = 'ollama' | 'openai_compatible' | 'anthropic';

/** A streamed answer: text deltas, then one `done` event with the full response. */
export type StreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; response: ChatResponse };

export interface LLMProvider {
  readonly name: ProviderName;
  readonly model: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse>;
  /**
   * Streams the answer. Connection and retryable HTTP errors are retried
   * before the first delta only; once text has been emitted an error ends
   * the stream, so a caller never receives duplicated text.
   */
  chatStream(
    messages: ChatMessage[],
    options?: Omit<ChatOptions, 'jsonSchema'>,
  ): AsyncGenerator<StreamEvent, void, undefined>;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface CallMetrics {
  provider: ProviderName;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  attempt: number;
  ok: boolean;
  /** Streaming calls only: time from request to first text delta. */
  timeToFirstTokenMs?: number;
}

export type MetricsSink = (m: CallMetrics) => void;

export const DEFAULT_TEMPERATURE = 0.2;
export const DEFAULT_MAX_RETRIES = 2;
/** Default upper bound on one request; a hung endpoint must not hold a route open. */
export const DEFAULT_TIMEOUT_MS = 60_000;
const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_DEFAULT_MAX_TOKENS = 1024;
const RETRY_BASE_DELAY_MS = 250;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

/**
 * An HTTP error from a provider. The message never contains the response
 * body, so it is safe to show; the body is kept in `detail` for server logs.
 */
export class ProviderHttpError extends Error {
  constructor(
    readonly provider: ProviderName,
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${provider} request failed with HTTP ${status}`);
    this.name = 'ProviderHttpError';
  }
  get retryable(): boolean {
    return RETRYABLE_STATUS.has(this.status);
  }
}

/** The provider sent a malformed stream, or reported an error inside it. */
export class ProviderStreamError extends Error {
  constructor(
    readonly provider: ProviderName,
    message: string,
  ) {
    super(`${provider} stream failed: ${message}`);
    this.name = 'ProviderStreamError';
  }
}

/** The request never got a response (DNS, refused connection, reset, timeout). */
export class ProviderNetworkError extends Error {
  constructor(
    readonly provider: ProviderName,
    readonly timedOut: boolean,
    options?: { cause?: unknown },
  ) {
    super(
      timedOut
        ? `${provider} did not answer in time`
        : `${provider} could not be reached`,
      options,
    );
    this.name = 'ProviderNetworkError';
  }
}

interface BaseConfig {
  model: string;
  fetchImpl?: FetchLike;
  maxRetries?: number;
  timeoutMs?: number;
  onMetrics?: MetricsSink;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const realSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

abstract class BaseProvider implements LLMProvider {
  abstract readonly name: ProviderName;
  readonly model: string;
  protected readonly fetchImpl: FetchLike;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly onMetrics?: MetricsSink;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(config: BaseConfig) {
    if (!config.model) throw new Error('An LLM model name is required');
    this.model = config.model;
    // Provider URLs are allow-listed when configured; a redirect could lead anywhere, so it is an error.
    this.fetchImpl =
      config.fetchImpl ??
      ((input, init) => fetch(input, { ...init, redirect: 'error' }));
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.onMetrics = config.onMetrics;
    this.sleep = config.sleep ?? realSleep;
  }

  protected abstract request(
    messages: ChatMessage[],
    options: ChatOptions,
  ): Promise<{
    content: string;
    model: string;
    inputTokens: number | null;
    outputTokens: number | null;
  }>;

  async chat(
    messages: ChatMessage[],
    options: ChatOptions = {},
  ): Promise<ChatResponse> {
    for (let attempt = 1; ; attempt++) {
      const started = performance.now();
      try {
        const out = await this.request(messages, options);
        const latencyMs = performance.now() - started;
        this.onMetrics?.({
          provider: this.name,
          model: out.model,
          latencyMs,
          inputTokens: out.inputTokens,
          outputTokens: out.outputTokens,
          attempt,
          ok: true,
        });
        return { ...out, provider: this.name, latencyMs };
      } catch (error) {
        const latencyMs = performance.now() - started;
        this.onMetrics?.({
          provider: this.name,
          model: this.model,
          latencyMs,
          inputTokens: null,
          outputTokens: null,
          attempt,
          ok: false,
        });
        const retryable =
          (error instanceof ProviderHttpError && error.retryable) ||
          error instanceof ProviderNetworkError;
        if (!retryable || attempt > this.maxRetries || options.signal?.aborted)
          throw error;
        await this.sleep(
          RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
          options.signal,
        );
      }
    }
  }

  /** Request body and URL for a streaming call. */
  protected abstract streamRequest(
    messages: ChatMessage[],
    options: ChatOptions,
  ): { url: string; body: unknown; headers: Record<string, string> };

  /** Turns one framed message of the stream into text and usage updates. */
  protected abstract parseStreamMessage(data: string): StreamUpdate;

  /** How the stream is framed: one JSON object per line, or server-sent events. */
  protected abstract readonly framing: 'ndjson' | 'sse';

  async *chatStream(
    messages: ChatMessage[],
    options: Omit<ChatOptions, 'jsonSchema'> = {},
  ): AsyncGenerator<StreamEvent, void, undefined> {
    for (let attempt = 1; ; attempt++) {
      const started = performance.now();
      let firstTokenAt: number | undefined;
      const usage: Usage = {
        model: this.model,
        inputTokens: null,
        outputTokens: null,
      };
      let content = '';
      try {
        const { url, body, headers } = this.streamRequest(messages, options);
        const response = await this.post(url, body, headers, options.signal);
        if (!response.body)
          throw new ProviderStreamError(this.name, 'response has no body');
        let finished = false;
        for await (const data of this.readFrames(
          response.body,
          options.signal,
        )) {
          const update = this.parseStreamMessage(data);
          if (update.model) usage.model = update.model;
          if (update.inputTokens !== undefined)
            usage.inputTokens = update.inputTokens;
          if (update.outputTokens !== undefined)
            usage.outputTokens = update.outputTokens;
          if (update.text) {
            firstTokenAt ??= performance.now();
            content += update.text;
            yield { type: 'delta', text: update.text };
          }
          if (update.done) {
            finished = true;
            break;
          }
        }
        if (!finished)
          throw new ProviderStreamError(
            this.name,
            'stream ended before completion',
          );
        const latencyMs = performance.now() - started;
        const timeToFirstTokenMs =
          firstTokenAt === undefined ? undefined : firstTokenAt - started;
        this.onMetrics?.({
          provider: this.name,
          model: usage.model,
          latencyMs,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          attempt,
          ok: true,
          timeToFirstTokenMs,
        });
        yield {
          type: 'done',
          response: {
            content,
            model: usage.model,
            provider: this.name,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            latencyMs,
          },
        };
        return;
      } catch (error) {
        const latencyMs = performance.now() - started;
        this.onMetrics?.({
          provider: this.name,
          model: usage.model,
          latencyMs,
          inputTokens: null,
          outputTokens: null,
          attempt,
          ok: false,
        });
        const retryable =
          (error instanceof ProviderHttpError && error.retryable) ||
          error instanceof ProviderNetworkError;
        if (
          content ||
          !retryable ||
          attempt > this.maxRetries ||
          options.signal?.aborted
        )
          throw error;
        await this.sleep(
          RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
          options.signal,
        );
      }
    }
  }

  /** Frames of the body; a broken connection while reading is a network error, as before the response. */
  private async *readFrames(
    body: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
  ): AsyncGenerator<string, void, undefined> {
    const iterator = frames(body, this.framing);
    for (;;) {
      let next: IteratorResult<string, void>;
      try {
        next = await iterator.next();
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new ProviderNetworkError(this.name, false, { cause: error });
      }
      if (next.done) return;
      yield next.value;
    }
  }

  protected async postJson(
    url: string,
    body: unknown,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const response = await this.post(url, body, headers, signal);
    return response.json();
  }

  private async post(
    url: string,
    body: unknown,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ProviderNetworkError(this.name, timeout.aborted, {
        cause: error,
      });
    }
    if (!response.ok)
      throw new ProviderHttpError(
        this.name,
        response.status,
        await response.text(),
      );
    return response;
  }
}

interface Usage {
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

/** What one stream message contributes; absent fields leave the running values unchanged. */
export interface StreamUpdate {
  text?: string;
  model?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  done?: boolean;
}

/**
 * Splits a byte stream into messages: each non-empty line for NDJSON, the
 * payload of each `data:` line for server-sent events (other SSE fields such
 * as `event:` are ignored; the JSON payloads carry their own type).
 */
export async function* frames(
  body: ReadableStream<Uint8Array>,
  framing: 'ndjson' | 'sse',
): AsyncGenerator<string, void, undefined> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = '';
  const emit = function* (line: string) {
    const trimmed = line.replace(/\r$/, '');
    if (framing === 'ndjson') {
      if (trimmed.trim()) yield trimmed;
    } else if (trimmed.startsWith('data:')) {
      yield trimmed.slice(5).trimStart();
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        yield* emit(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer) yield* emit(buffer);
  } finally {
    reader.releaseLock();
  }
}

function parseJsonLine(
  provider: ProviderName,
  data: string,
): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(data);
    if (value && typeof value === 'object')
      return value as Record<string, unknown>;
  } catch {
    // reported below
  }
  throw new ProviderStreamError(provider, 'malformed stream message');
}

// --------------------------------------------------------------------------

export class OllamaProvider extends BaseProvider {
  readonly name = 'ollama' as const;
  private readonly baseUrl: string;
  private readonly think?: boolean;

  /**
   * `think` turns a reasoning model's thinking phase on or off (Ollama `think`
   * field). Left undefined, nothing is sent and the model's default applies;
   * models without a thinking mode may reject an explicit value.
   */
  constructor(config: BaseConfig & { baseUrl: string; think?: boolean }) {
    super(config);
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.think = config.think;
  }

  protected readonly framing = 'ndjson' as const;

  private body(messages: ChatMessage[], options: ChatOptions, stream: boolean) {
    return {
      model: this.model,
      messages,
      stream,
      ...(this.think !== undefined ? { think: this.think } : {}),
      ...(options.jsonSchema ? { format: options.jsonSchema } : {}),
      options: {
        temperature: options.temperature ?? DEFAULT_TEMPERATURE,
        ...(options.maxTokens ? { num_predict: options.maxTokens } : {}),
      },
    };
  }

  protected streamRequest(messages: ChatMessage[], options: ChatOptions) {
    return {
      url: `${this.baseUrl}/api/chat`,
      body: this.body(messages, options, true),
      headers: {},
    };
  }

  protected parseStreamMessage(data: string): StreamUpdate {
    const line = parseJsonLine(this.name, data) as {
      message?: { content?: unknown };
      model?: unknown;
      done?: unknown;
      error?: unknown;
      prompt_eval_count?: unknown;
      eval_count?: unknown;
    };
    if (typeof line.error === 'string')
      throw new ProviderStreamError(this.name, line.error);
    return {
      text:
        typeof line.message?.content === 'string'
          ? line.message.content
          : undefined,
      model: typeof line.model === 'string' ? line.model : undefined,
      ...(typeof line.prompt_eval_count === 'number'
        ? { inputTokens: line.prompt_eval_count }
        : {}),
      ...(typeof line.eval_count === 'number'
        ? { outputTokens: line.eval_count }
        : {}),
      done: line.done === true,
    };
  }

  protected async request(messages: ChatMessage[], options: ChatOptions) {
    const data = (await this.postJson(
      `${this.baseUrl}/api/chat`,
      this.body(messages, options, false),
      {},
      options.signal,
    )) as {
      message?: { content?: string };
      model?: string;
      prompt_eval_count?: number;
      eval_count?: number;
    };
    if (typeof data.message?.content !== 'string')
      throw new Error('Ollama returned no message content');
    return {
      content: data.message.content,
      model: data.model ?? this.model,
      inputTokens: data.prompt_eval_count ?? null,
      outputTokens: data.eval_count ?? null,
    };
  }
}

// --------------------------------------------------------------------------

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export class OpenAICompatibleProvider extends BaseProvider {
  readonly name = 'openai_compatible' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: BaseConfig & { apiKey: string; baseUrl?: string }) {
    super(config);
    if (!config.apiKey)
      throw new Error(
        'LLM_API_KEY is required for the openai_compatible provider',
      );
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? OPENAI_BASE_URL).replace(/\/+$/, '');
  }

  protected readonly framing = 'sse' as const;

  private body(messages: ChatMessage[], options: ChatOptions) {
    return {
      model: this.model,
      messages,
      temperature: options.temperature ?? DEFAULT_TEMPERATURE,
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      ...(options.jsonSchema
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'output',
                schema: options.jsonSchema,
                strict: true,
              },
            },
          }
        : {}),
    };
  }

  protected streamRequest(messages: ChatMessage[], options: ChatOptions) {
    return {
      url: `${this.baseUrl}/chat/completions`,
      body: {
        ...this.body(messages, options),
        stream: true,
        stream_options: { include_usage: true },
      },
      headers: { Authorization: `Bearer ${this.apiKey}` },
    };
  }

  protected parseStreamMessage(data: string): StreamUpdate {
    if (data === '[DONE]') return { done: true };
    const chunk = parseJsonLine(this.name, data) as {
      choices?: Array<{ delta?: { content?: unknown } }>;
      model?: unknown;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null;
      error?: { message?: unknown };
    };
    if (chunk.error)
      throw new ProviderStreamError(
        this.name,
        typeof chunk.error.message === 'string'
          ? chunk.error.message
          : 'error event',
      );
    const text = chunk.choices?.[0]?.delta?.content;
    return {
      text: typeof text === 'string' ? text : undefined,
      model: typeof chunk.model === 'string' ? chunk.model : undefined,
      ...(typeof chunk.usage?.prompt_tokens === 'number'
        ? { inputTokens: chunk.usage.prompt_tokens }
        : {}),
      ...(typeof chunk.usage?.completion_tokens === 'number'
        ? { outputTokens: chunk.usage.completion_tokens }
        : {}),
    };
  }

  protected async request(messages: ChatMessage[], options: ChatOptions) {
    const data = (await this.postJson(
      `${this.baseUrl}/chat/completions`,
      this.body(messages, options),
      { Authorization: `Bearer ${this.apiKey}` },
      options.signal,
    )) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string')
      throw new Error('OpenAI-compatible endpoint returned no choices');
    return {
      content,
      model: data.model ?? this.model,
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
    };
  }
}

// --------------------------------------------------------------------------

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com';

export class AnthropicProvider extends BaseProvider {
  readonly name = 'anthropic' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: BaseConfig & { apiKey: string; baseUrl?: string }) {
    super(config);
    if (!config.apiKey)
      throw new Error('LLM_API_KEY is required for the anthropic provider');
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, '');
  }

  protected readonly framing = 'sse' as const;

  private body(messages: ChatMessage[], options: ChatOptions) {
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content);
    if (options.jsonSchema) {
      system.push(
        `Respond with a single JSON object that validates against this JSON schema, and nothing else:\n${JSON.stringify(options.jsonSchema)}`,
      );
    }
    return {
      model: this.model,
      max_tokens: options.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
      temperature: options.temperature ?? DEFAULT_TEMPERATURE,
      ...(system.length ? { system: system.join('\n\n') } : {}),
      messages: messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content })),
    };
  }

  private get headers() {
    return { 'x-api-key': this.apiKey, 'anthropic-version': ANTHROPIC_VERSION };
  }

  protected streamRequest(messages: ChatMessage[], options: ChatOptions) {
    return {
      url: `${this.baseUrl}/v1/messages`,
      body: { ...this.body(messages, options), stream: true },
      headers: this.headers,
    };
  }

  protected parseStreamMessage(data: string): StreamUpdate {
    const event = parseJsonLine(this.name, data) as {
      type?: unknown;
      message?: {
        model?: unknown;
        usage?: { input_tokens?: unknown; output_tokens?: unknown };
      };
      delta?: { type?: unknown; text?: unknown };
      usage?: { output_tokens?: unknown };
      error?: { message?: unknown };
    };
    switch (event.type) {
      case 'message_start':
        return {
          model:
            typeof event.message?.model === 'string'
              ? event.message.model
              : undefined,
          ...(typeof event.message?.usage?.input_tokens === 'number'
            ? { inputTokens: event.message.usage.input_tokens }
            : {}),
        };
      case 'content_block_delta':
        return {
          text:
            event.delta?.type === 'text_delta' &&
            typeof event.delta.text === 'string'
              ? event.delta.text
              : undefined,
        };
      case 'message_delta':
        return typeof event.usage?.output_tokens === 'number'
          ? { outputTokens: event.usage.output_tokens }
          : {};
      case 'message_stop':
        return { done: true };
      case 'error':
        throw new ProviderStreamError(
          this.name,
          typeof event.error?.message === 'string'
            ? event.error.message
            : 'error event',
        );
      default:
        return {};
    }
  }

  protected async request(messages: ChatMessage[], options: ChatOptions) {
    const data = (await this.postJson(
      `${this.baseUrl}/v1/messages`,
      this.body(messages, options),
      this.headers,
      options.signal,
    )) as {
      content?: Array<{ type: string; text?: string }>;
      model?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('');
    if (!text) throw new Error('Anthropic returned no text content');
    return {
      content: text,
      model: data.model ?? this.model,
      inputTokens: data.usage?.input_tokens ?? null,
      outputTokens: data.usage?.output_tokens ?? null,
    };
  }
}

// --------------------------------------------------------------------------

export interface ProviderSettings {
  provider: ProviderName;
  model: string;
  baseUrl?: string;
  apiKey?: string;
  /** Ollama only: thinking phase on or off; undefined keeps the model default. */
  think?: boolean;
}

/**
 * OLLAMA_THINK: "off" (default, the setting every bake-off used), "on", or
 * "default" to leave the model's own behaviour.
 */
export function ollamaThinkFromEnv(
  env: Record<string, string | undefined>,
): boolean | undefined {
  const value = (env.OLLAMA_THINK ?? 'off').trim().toLowerCase();
  if (value === 'off') return false;
  if (value === 'on') return true;
  if (value === 'default') return undefined;
  throw new ProviderConfigError(
    `OLLAMA_THINK must be on, off or default; got "${env.OLLAMA_THINK}"`,
  );
}

/** Build a provider from explicit settings. */
export function createProvider(
  settings: ProviderSettings,
  extra: Omit<BaseConfig, 'model'> = {},
): LLMProvider {
  switch (settings.provider) {
    case 'ollama':
      if (!settings.baseUrl)
        throw new Error('OLLAMA_BASE_URL is required for the ollama provider');
      return new OllamaProvider({
        ...extra,
        model: settings.model,
        baseUrl: settings.baseUrl,
        think: settings.think,
      });
    case 'openai_compatible':
      return new OpenAICompatibleProvider({
        ...extra,
        model: settings.model,
        apiKey: settings.apiKey ?? '',
        baseUrl: settings.baseUrl,
      });
    case 'anthropic':
      return new AnthropicProvider({
        ...extra,
        model: settings.model,
        apiKey: settings.apiKey ?? '',
        baseUrl: settings.baseUrl,
      });
  }
}

/** Cloud vendors an administrator can choose; each has its own key variable. */
export type CloudVendor = 'openai' | 'openai_compatible' | 'anthropic';

/**
 * The environment variable holding each vendor's key. A key is only ever sent
 * to the vendor it belongs to: OpenAI keys to api.openai.com, Anthropic keys to
 * api.anthropic.com, and LLM_API_KEY only to the LLM_BASE_URL set beside it.
 */
export const CLOUD_KEY_VARIABLES: Readonly<Record<CloudVendor, string>> = {
  openai: 'OPENAI_API_KEY',
  openai_compatible: 'LLM_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderConfigError';
  }
}

/** Settings for a cloud vendor, with the key and endpoint read from the server environment only. */
export function cloudProviderSettings(
  vendor: CloudVendor,
  model: string,
  env: Record<string, string | undefined>,
): ProviderSettings {
  const apiKey = env[CLOUD_KEY_VARIABLES[vendor]] || undefined;
  if (!apiKey)
    throw new ProviderConfigError(
      `${CLOUD_KEY_VARIABLES[vendor]} is not set on the server`,
    );
  switch (vendor) {
    case 'openai':
      return {
        provider: 'openai_compatible',
        model,
        apiKey,
        baseUrl: OPENAI_BASE_URL,
      };
    case 'anthropic':
      return {
        provider: 'anthropic',
        model,
        apiKey,
        baseUrl: ANTHROPIC_BASE_URL,
      };
    case 'openai_compatible': {
      const baseUrl = env.LLM_BASE_URL || undefined;
      if (!baseUrl)
        throw new ProviderConfigError(
          'LLM_BASE_URL is required with LLM_API_KEY for an OpenAI-compatible endpoint',
        );
      return { provider: 'openai_compatible', model, apiKey, baseUrl };
    }
  }
}

const ENV_PROVIDERS = [
  'ollama',
  'openai',
  'openai_compatible',
  'anthropic',
] as const;

/**
 * Read provider settings from environment variables (used when the database
 * holds no configuration). Keys are only ever read from the server environment.
 */
export function providerSettingsFromEnv(
  env: Record<string, string | undefined>,
): ProviderSettings {
  const choice = env.LLM_PROVIDER ?? 'ollama';
  if (!(ENV_PROVIDERS as readonly string[]).includes(choice)) {
    throw new ProviderConfigError(
      `LLM_PROVIDER must be one of ${ENV_PROVIDERS.join(', ')}; got "${env.LLM_PROVIDER}"`,
    );
  }
  const model = env.LLM_MODEL;
  if (!model) throw new ProviderConfigError('LLM_MODEL is required');
  if (choice === 'ollama')
    return {
      provider: 'ollama',
      model,
      baseUrl: env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
      think: ollamaThinkFromEnv(env),
    };
  return cloudProviderSettings(choice as CloudVendor, model, env);
}

/** Parse a JSON answer, tolerating a fenced code block around it. */
export function parseJsonAnswer(content: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(content);
  const candidate = (fenced?.[1] ?? content).trim();
  return JSON.parse(candidate);
}
