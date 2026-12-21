/**
 * Server-side LLM factory.
 *
 * Non-secret choices (local or cloud, model names, cloud provider) come from
 * the admin-only public.llm_config row. Everything that receives or carries a
 * secret comes only from the server environment: LLM_API_KEY and
 * LLM_BASE_URL. An administrator therefore cannot point the server key at an
 * arbitrary host. The local Ollama URL is checked against the allow-list
 * before any request is made.
 */
import { createClient } from '@supabase/supabase-js';

import {
  type LLMProvider,
  type ProviderName,
  type ProviderSettings,
  createProvider,
  providerSettingsFromEnv,
} from './providers';
import { assertAllowedLocalLlmUrl } from './url-allowlist';

export type { ChatMessage, ChatOptions, ChatResponse, LLMProvider } from './providers';

export type DeploymentMode = 'local' | 'cloud';

export interface LlmConfigRow {
  deployment_mode: DeploymentMode;
  local_model: string;
  local_url: string;
  cloud_model: string;
  cloud_provider: 'openai' | 'openai_compatible' | 'anthropic';
}

type Env = Record<string, string | undefined>;

/** How long a read of llm_config is reused; admin changes apply within this delay. */
export const CONFIG_CACHE_MS = 5_000;

/** Resolve provider settings from the stored config row and the environment. */
export function resolveProviderSettings(config: LlmConfigRow | null, env: Env): ProviderSettings {
  if (!config) return providerSettingsFromEnv({ LLM_MODEL: env.OLLAMA_LLM_MODEL, ...env });

  if (config.deployment_mode === 'local') {
    return { provider: 'ollama', model: config.local_model, baseUrl: assertAllowedLocalLlmUrl(config.local_url) };
  }

  const provider: ProviderName = config.cloud_provider === 'anthropic' ? 'anthropic' : 'openai_compatible';
  return {
    provider,
    model: config.cloud_model,
    apiKey: env.LLM_API_KEY,
    // A custom endpoint applies only to the explicit OpenAI-compatible choice.
    baseUrl: config.cloud_provider === 'openai_compatible' ? env.LLM_BASE_URL || undefined : undefined,
  };
}

/** True when a cloud key is configured on the server (the key itself is never exposed). */
export function hasCloudKey(env: Env = process.env): boolean {
  return Boolean(env.LLM_API_KEY);
}

let cache: { at: number; row: LlmConfigRow | null } | null = null;

/** For tests. */
export function resetLlmConfigCache(): void {
  cache = null;
}

export async function readLlmConfig(env: Env = process.env, now: () => number = Date.now): Promise<LlmConfigRow | null> {
  if (cache && now() - cache.at < CONFIG_CACHE_MS) return cache.row;
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data, error } = await admin
    .from('llm_config')
    .select('deployment_mode, local_model, local_url, cloud_model, cloud_provider')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw new Error(`Could not read llm_config: ${error.message}`);
  cache = { at: now(), row: (data as LlmConfigRow | null) ?? null };
  return cache.row;
}

/** The single source of truth for local vs cloud, used by chat, transcription and vision. */
export async function getDeploymentMode(env: Env = process.env): Promise<DeploymentMode> {
  const row = await readLlmConfig(env);
  return row?.deployment_mode ?? (env.DEPLOYMENT_MODE === 'cloud' ? 'cloud' : 'local');
}

export async function createLLMProvider(env: Env = process.env): Promise<LLMProvider> {
  return createProvider(resolveProviderSettings(await readLlmConfig(env), env));
}
