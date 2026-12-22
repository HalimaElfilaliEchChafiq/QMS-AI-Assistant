/**
 * Server-side LLM factory.
 *
 * Non-secret choices (local or cloud, model names, cloud provider) come from
 * the admin-only public.llm_config row. Everything that receives or carries a
 * secret comes only from the server environment, with one key per vendor
 * (OPENAI_API_KEY, ANTHROPIC_API_KEY, or LLM_API_KEY paired with
 * LLM_BASE_URL). Choosing another vendor in the settings therefore selects
 * another key; no key is ever sent to a vendor it was not issued for. The local Ollama URL is checked against the allow-list
 * before any request is made.
 */
import { createClient } from '@supabase/supabase-js';

import {
  CLOUD_KEY_VARIABLES,
  type CloudVendor,
  type LLMProvider,
  type ProviderSettings,
  cloudProviderSettings,
  createProvider,
  ollamaThinkFromEnv,
  providerSettingsFromEnv,
} from './providers';
import { assertAllowedLocalLlmUrl } from './url-allowlist';

export type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  LLMProvider,
} from './providers';

export type DeploymentMode = 'local' | 'cloud';

export interface LlmConfigRow {
  deployment_mode: DeploymentMode;
  local_model: string;
  local_url: string;
  cloud_model: string;
  cloud_provider: CloudVendor;
}

type Env = Record<string, string | undefined>;

/** How long a read of llm_config is reused; admin changes apply within this delay. */
export const CONFIG_CACHE_MS = 5_000;

/** Resolve provider settings from the stored config row and the environment. */
export function resolveProviderSettings(
  config: LlmConfigRow | null,
  env: Env,
): ProviderSettings {
  if (!config)
    return providerSettingsFromEnv({ LLM_MODEL: env.OLLAMA_LLM_MODEL, ...env });

  if (config.deployment_mode === 'local') {
    return {
      provider: 'ollama',
      model: config.local_model,
      baseUrl: assertAllowedLocalLlmUrl(config.local_url),
      think: ollamaThinkFromEnv(env),
    };
  }

  return cloudProviderSettings(config.cloud_provider, config.cloud_model, env);
}

/** Which cloud vendors have a key configured on the server (the keys themselves are never exposed). */
export function configuredCloudKeys(
  env: Env = process.env,
): Record<CloudVendor, boolean> {
  return {
    openai: Boolean(env[CLOUD_KEY_VARIABLES.openai]),
    openai_compatible: Boolean(
      env[CLOUD_KEY_VARIABLES.openai_compatible] && env.LLM_BASE_URL,
    ),
    anthropic: Boolean(env[CLOUD_KEY_VARIABLES.anthropic]),
  };
}

let cache: { at: number; row: LlmConfigRow | null } | null = null;

/** For tests. */
export function resetLlmConfigCache(): void {
  cache = null;
}

export async function readLlmConfig(
  env: Env = process.env,
  now: () => number = Date.now,
): Promise<LlmConfigRow | null> {
  if (cache && now() - cache.at < CONFIG_CACHE_MS) return cache.row;
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false },
  });
  const { data, error } = await admin
    .from('llm_config')
    .select(
      'deployment_mode, local_model, local_url, cloud_model, cloud_provider',
    )
    .eq('id', 1)
    .maybeSingle();
  if (error) throw new Error(`Could not read llm_config: ${error.message}`);
  cache = { at: now(), row: (data as LlmConfigRow | null) ?? null };
  return cache.row;
}

/** The single source of truth for local vs cloud, used by chat, transcription and vision. */
export async function getDeploymentMode(
  env: Env = process.env,
): Promise<DeploymentMode> {
  const row = await readLlmConfig(env);
  return (
    row?.deployment_mode ??
    (env.DEPLOYMENT_MODE === 'cloud' ? 'cloud' : 'local')
  );
}

export async function createLLMProvider(
  env: Env = process.env,
): Promise<LLMProvider> {
  return createProvider(resolveProviderSettings(await readLlmConfig(env), env));
}
