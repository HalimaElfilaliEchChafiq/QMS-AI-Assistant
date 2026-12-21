import { describe, expect, it } from 'vitest';

import { type LlmConfigRow, hasCloudKey, resolveProviderSettings } from '../client';
import { DisallowedUrlError } from '../url-allowlist';

const base: LlmConfigRow = {
  deployment_mode: 'local',
  local_model: 'qwen3.5:9b',
  local_url: 'http://127.0.0.1:11434',
  cloud_model: 'gpt-4.1-mini',
  cloud_provider: 'openai',
  cloud_base_url: null,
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

  it('passes a custom OpenAI-compatible base URL', () => {
    const s = resolveProviderSettings({ ...base, deployment_mode: 'cloud', cloud_provider: 'openai_compatible', cloud_base_url: 'https://api.groq.com/openai/v1' }, { LLM_API_KEY: 'k' });
    expect(s.baseUrl).toBe('https://api.groq.com/openai/v1');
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
