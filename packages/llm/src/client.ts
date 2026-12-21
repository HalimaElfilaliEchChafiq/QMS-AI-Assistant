/**
 * Server-side LLM factory.
 *
 * Non-secret settings (mode, model names, provider, base URL) come from the
 * admin-only public.llm_config row; provider API keys come only from the
 * server environment (LLM_API_KEY). The local URL is checked against the
 * allow-list before any request is made.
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

export interface LlmConfigRow {
  deployment_mode: 'local' | 'cloud';
  local_model: string;
  local_url: string;
  cloud_model: string;
  cloud_provider: 'openai' | 'openai_compatible' | 'anthropic';
  cloud_base_url: string | null;
}

type Env = Record<string, string | undefined>;

/** Resolve provider settings from the stored config row and the environment. */
export function resolveProviderSettings(config: LlmConfigRow | null, env: Env): ProviderSettings {
  if (!config) return providerSettingsFromEnv({ LLM_MODEL: env.OLLAMA_LLM_MODEL, ...env });

  if (config.deployment_mode === 'local') {
    return {
      provider: 'ollama',
      model: config.local_model,
      baseUrl: assertAllowedLocalLlmUrl(config.local_url),
    };
  }

  const provider: ProviderName = config.cloud_provider === 'anthropic' ? 'anthropic' : 'openai_compatible';
  return {
    provider,
    model: config.cloud_model,
    apiKey: env.LLM_API_KEY,
    baseUrl: config.cloud_base_url ?? undefined,
  };
}

/** True when a cloud key is configured on the server (the key itself is never exposed). */
export function hasCloudKey(env: Env = process.env): boolean {
  return Boolean(env.LLM_API_KEY);
}

async function readConfig(env: Env): Promise<LlmConfigRow | null> {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data, error } = await admin
    .from('llm_config')
    .select('deployment_mode, local_model, local_url, cloud_model, cloud_provider, cloud_base_url')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw new Error(`Could not read llm_config: ${error.message}`);
  return (data as LlmConfigRow | null) ?? null;
}

export async function createLLMProvider(env: Env = process.env): Promise<LLMProvider> {
  return createProvider(resolveProviderSettings(await readConfig(env), env));
}
