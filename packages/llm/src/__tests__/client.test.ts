import { afterEach, describe, expect, it } from 'vitest';

import { type LlmConfigRow, getDeploymentMode, hasCloudKey, readLlmConfig, resetLlmConfigCache, resolveProviderSettings } from '../client';
import { DisallowedUrlError } from '../url-allowlist';

const base: LlmConfigRow = {
  deployment_mode: 'local',
  local_model: 'qwen3.5:9b',
  local_url: 'http://127.0.0.1:11434',
  cloud_model: 'gpt-4.1-mini',
  cloud_provider: 'openai',
};

describe('resolveProviderSettings', () => {
  it('uses Ollama with the allow-listed URL in local mode', () => {
    expect(resolveProviderSettings(base, {})).toEqual({ provider: 'ollama', model: 'qwen3.5:9b', baseUrl: 'http://127.0.0.1:11434' });
  });

  it('refuses a local URL outside the allow-list (SSRF)', () => {
    expect(() => resolveProviderSettings({ ...base, local_url: 'http://169.254.169.254' }, {})).toThrow(DisallowedUrlError);
  });

  it('reads the cloud key from the environment only', () => {
    const s = resolveProviderSettings({ ...base, deployment_mode: 'cloud' }, { LLM_API_KEY: 'sk-test' });
    expect(s).toEqual({ provider: 'openai_compatible', model: 'gpt-4.1-mini', apiKey: 'sk-test', baseUrl: undefined });
  });

  it('selects Anthropic by configuration', () => {
    const s = resolveProviderSettings({ ...base, deployment_mode: 'cloud', cloud_provider: 'anthropic', cloud_model: 'claude-sonnet-5-5' }, { LLM_API_KEY: 'k' });
    expect(s.provider).toBe('anthropic');
  });

  it('takes the OpenAI-compatible endpoint from the server environment only', () => {
    const s = resolveProviderSettings(
      { ...base, deployment_mode: 'cloud', cloud_provider: 'openai_compatible' },
      { LLM_API_KEY: 'k', LLM_BASE_URL: 'https://api.groq.com/openai/v1' },
    );
    expect(s.baseUrl).toBe('https://api.groq.com/openai/v1');
  });

  it('ignores LLM_BASE_URL when the provider is plain OpenAI', () => {
    const s = resolveProviderSettings({ ...base, deployment_mode: 'cloud' }, { LLM_API_KEY: 'k', LLM_BASE_URL: 'https://elsewhere.example' });
    expect(s.baseUrl).toBeUndefined();
  });

  it('ignores any extra column a row might carry (no stored endpoint can redirect the key)', () => {
    const row = { ...base, deployment_mode: 'cloud' as const, cloud_base_url: 'https://attacker.example' };
    expect(resolveProviderSettings(row, { LLM_API_KEY: 'k' }).baseUrl).toBeUndefined();
  });

  it('falls back to the environment when no row exists', () => {
    expect(resolveProviderSettings(null, { OLLAMA_LLM_MODEL: 'qwen' })).toMatchObject({ provider: 'ollama', model: 'qwen' });
  });
});

describe('hasCloudKey', () => {
  it('reports presence without exposing the value', () => {
    expect(hasCloudKey({ LLM_API_KEY: 'x' })).toBe(true);
    expect(hasCloudKey({})).toBe(false);
  });
});

describe('readLlmConfig / getDeploymentMode without database credentials', () => {
  afterEach(() => resetLlmConfigCache());

  it('returns null when Supabase is not configured', async () => {
    await expect(readLlmConfig({})).resolves.toBeNull();
  });

  it('falls back to DEPLOYMENT_MODE, defaulting to local', async () => {
    await expect(getDeploymentMode({})).resolves.toBe('local');
    await expect(getDeploymentMode({ DEPLOYMENT_MODE: 'cloud' })).resolves.toBe('cloud');
    await expect(getDeploymentMode({ DEPLOYMENT_MODE: 'something-else' })).resolves.toBe('local');
  });
});
