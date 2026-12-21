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

export interface LLMProvider {
  readonly name: ProviderName;
  readonly model: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse>;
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

/** The request never got a response (DNS, refused connection, reset, timeout). */
export class ProviderNetworkError extends Error {
  constructor(
    readonly provider: ProviderName,
    readonly timedOut: boolean,
    options?: { cause?: unknown },
  ) {
    super(timedOut ? `${provider} did not answer in time` : `${provider} could not be reached`, options);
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
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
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
    this.fetchImpl = config.fetchImpl ?? ((input, init) => fetch(input, init));
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.onMetrics = config.onMetrics;
    this.sleep = config.sleep ?? realSleep;
  }

  protected abstract request(
    messages: ChatMessage[],
    options: ChatOptions,
  ): Promise<{ content: string; model: string; inputTokens: number | null; outputTokens: number | null }>;

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<ChatResponse> {
    for (let attempt = 1; ; attempt++) {
      const started = performance.now();
      try {
        const out = await this.request(messages, options);
        const latencyMs = performance.now() - started;
        this.onMetrics?.({ provider: this.name, model: out.model, latencyMs, inputTokens: out.inputTokens, outputTokens: out.outputTokens, attempt, ok: true });
        return { ...out, provider: this.name, latencyMs };
      } catch (error) {
        const latencyMs = performance.now() - started;
        this.onMetrics?.({ provider: this.name, model: this.model, latencyMs, inputTokens: null, outputTokens: null, attempt, ok: false });
        const retryable =
          (error instanceof ProviderHttpError && error.retryable) || error instanceof ProviderNetworkError;
        if (!retryable || attempt > this.maxRetries || options.signal?.aborted) throw error;
        await this.sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), options.signal);
      }
    }
  }

  protected async postJson(url: string, body: unknown, headers: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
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
      throw new ProviderNetworkError(this.name, timeout.aborted, { cause: error });
    }
    if (!response.ok) throw new ProviderHttpError(this.name, response.status, await response.text());
    return response.json();
  }
}

// --------------------------------------------------------------------------

export class OllamaProvider extends BaseProvider {
  readonly name = 'ollama' as const;
  private readonly baseUrl: string;

  constructor(config: BaseConfig & { baseUrl: string }) {
    super(config);
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
  }

  protected async request(messages: ChatMessage[], options: ChatOptions) {
    const data = (await this.postJson(
      `${this.baseUrl}/api/chat`,
      {
        model: this.model,
        messages,
        stream: false,
        ...(options.jsonSchema ? { format: options.jsonSchema } : {}),
        options: {
          temperature: options.temperature ?? DEFAULT_TEMPERATURE,
          ...(options.maxTokens ? { num_predict: options.maxTokens } : {}),
        },
      },
      {},
      options.signal,
    )) as { message?: { content?: string }; model?: string; prompt_eval_count?: number; eval_count?: number };
    if (typeof data.message?.content !== 'string') throw new Error('Ollama returned no message content');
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
    if (!config.apiKey) throw new Error('LLM_API_KEY is required for the openai_compatible provider');
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? OPENAI_BASE_URL).replace(/\/+$/, '');
  }

  protected async request(messages: ChatMessage[], options: ChatOptions) {
    const data = (await this.postJson(
      `${this.baseUrl}/chat/completions`,
      {
        model: this.model,
        messages,
        temperature: options.temperature ?? DEFAULT_TEMPERATURE,
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
        ...(options.jsonSchema
          ? { response_format: { type: 'json_schema', json_schema: { name: 'output', schema: options.jsonSchema, strict: true } } }
          : {}),
      },
      { Authorization: `Bearer ${this.apiKey}` },
      options.signal,
    )) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('OpenAI-compatible endpoint returned no choices');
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
    if (!config.apiKey) throw new Error('LLM_API_KEY is required for the anthropic provider');
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, '');
  }

  protected async request(messages: ChatMessage[], options: ChatOptions) {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content);
    if (options.jsonSchema) {
      system.push(`Respond with a single JSON object that validates against this JSON schema, and nothing else:\n${JSON.stringify(options.jsonSchema)}`);
    }
    const data = (await this.postJson(
      `${this.baseUrl}/v1/messages`,
      {
        model: this.model,
        max_tokens: options.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
        temperature: options.temperature ?? DEFAULT_TEMPERATURE,
        ...(system.length ? { system: system.join('\n\n') } : {}),
        messages: messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content })),
      },
      { 'x-api-key': this.apiKey, 'anthropic-version': ANTHROPIC_VERSION },
      options.signal,
    )) as {
      content?: Array<{ type: string; text?: string }>;
      model?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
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
}

/** Build a provider from explicit settings. */
export function createProvider(settings: ProviderSettings, extra: Omit<BaseConfig, 'model'> = {}): LLMProvider {
  switch (settings.provider) {
    case 'ollama':
      if (!settings.baseUrl) throw new Error('OLLAMA_BASE_URL is required for the ollama provider');
      return new OllamaProvider({ ...extra, model: settings.model, baseUrl: settings.baseUrl });
    case 'openai_compatible':
      return new OpenAICompatibleProvider({ ...extra, model: settings.model, apiKey: settings.apiKey ?? '', baseUrl: settings.baseUrl });
    case 'anthropic':
      return new AnthropicProvider({ ...extra, model: settings.model, apiKey: settings.apiKey ?? '', baseUrl: settings.baseUrl });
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
export function cloudProviderSettings(vendor: CloudVendor, model: string, env: Record<string, string | undefined>): ProviderSettings {
  const apiKey = env[CLOUD_KEY_VARIABLES[vendor]] || undefined;
  if (!apiKey) throw new ProviderConfigError(`${CLOUD_KEY_VARIABLES[vendor]} is not set on the server`);
  switch (vendor) {
    case 'openai':
      return { provider: 'openai_compatible', model, apiKey, baseUrl: OPENAI_BASE_URL };
    case 'anthropic':
      return { provider: 'anthropic', model, apiKey, baseUrl: ANTHROPIC_BASE_URL };
    case 'openai_compatible': {
      const baseUrl = env.LLM_BASE_URL || undefined;
      if (!baseUrl) throw new ProviderConfigError('LLM_BASE_URL is required with LLM_API_KEY for an OpenAI-compatible endpoint');
      return { provider: 'openai_compatible', model, apiKey, baseUrl };
    }
  }
}

const ENV_PROVIDERS = ['ollama', 'openai', 'openai_compatible', 'anthropic'] as const;

/**
 * Read provider settings from environment variables (used when the database
 * holds no configuration). Keys are only ever read from the server environment.
 */
export function providerSettingsFromEnv(env: Record<string, string | undefined>): ProviderSettings {
  const choice = env.LLM_PROVIDER ?? 'ollama';
  if (!(ENV_PROVIDERS as readonly string[]).includes(choice)) {
    throw new ProviderConfigError(`LLM_PROVIDER must be one of ${ENV_PROVIDERS.join(', ')}; got "${env.LLM_PROVIDER}"`);
  }
  const model = env.LLM_MODEL;
  if (!model) throw new ProviderConfigError('LLM_MODEL is required');
  if (choice === 'ollama') return { provider: 'ollama', model, baseUrl: env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434' };
  return cloudProviderSettings(choice as CloudVendor, model, env);
}

/** Parse a JSON answer, tolerating a fenced code block around it. */
export function parseJsonAnswer(content: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(content);
  const candidate = (fenced?.[1] ?? content).trim();
  return JSON.parse(candidate);
}
