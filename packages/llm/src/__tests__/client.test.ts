import { afterEach, describe, expect, it } from 'vitest';

import {
  type LlmConfigRow,
  configuredCloudKeys,
  getDeploymentMode,
  readLlmConfig,
  resetLlmConfigCache,
  resolveProviderSettings,
} from '../client';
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
    expect(resolveProviderSettings(base, {})).toEqual({
      provider: 'ollama',
      model: 'qwen3.5:9b',
      baseUrl: 'http://127.0.0.1:11434',
      think: false,
    });
  });

  it('refuses a local URL outside the allow-list (SSRF)', () => {
    expect(() =>
      resolveProviderSettings(
        { ...base, local_url: 'http://169.254.169.254' },
        {},
      ),
    ).toThrow(DisallowedUrlError);
  });

  it('sends an OpenAI key only to the OpenAI endpoint', () => {
    const s = resolveProviderSettings(
      { ...base, deployment_mode: 'cloud' },
      {
        OPENAI_API_KEY: 'sk-openai',
        LLM_API_KEY: 'other',
        LLM_BASE_URL: 'https://elsewhere.example',
      },
    );
    expect(s).toEqual({
      provider: 'openai_compatible',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      baseUrl: 'https://api.openai.com/v1',
    });
  });

  it('sends the Anthropic key only to Anthropic', () => {
    const s = resolveProviderSettings(
      {
        ...base,
        deployment_mode: 'cloud',
        cloud_provider: 'anthropic',
        cloud_model: 'claude-sonnet-5-5',
      },
      { ANTHROPIC_API_KEY: 'ak', OPENAI_API_KEY: 'sk-openai' },
    );
    expect(s).toMatchObject({
      provider: 'anthropic',
      apiKey: 'ak',
      baseUrl: 'https://api.anthropic.com',
    });
  });

  it('never falls back to another vendor key when the selected one is missing', () => {
    expect(() =>
      resolveProviderSettings(
        { ...base, deployment_mode: 'cloud', cloud_provider: 'anthropic' },
        { OPENAI_API_KEY: 'sk-openai', LLM_API_KEY: 'x' },
      ),
    ).toThrow(/ANTHROPIC_API_KEY is not set/);
  });

  it('pairs LLM_API_KEY with LLM_BASE_URL for an OpenAI-compatible endpoint', () => {
    const s = resolveProviderSettings(
      {
        ...base,
        deployment_mode: 'cloud',
        cloud_provider: 'openai_compatible',
      },
      { LLM_API_KEY: 'gsk', LLM_BASE_URL: 'https://api.groq.com/openai/v1' },
    );
    expect(s).toMatchObject({
      apiKey: 'gsk',
      baseUrl: 'https://api.groq.com/openai/v1',
    });
    expect(() =>
      resolveProviderSettings(
        {
          ...base,
          deployment_mode: 'cloud',
          cloud_provider: 'openai_compatible',
        },
        { LLM_API_KEY: 'gsk' },
      ),
    ).toThrow(/LLM_BASE_URL is required/);
  });

  it('ignores any extra column a row might carry (no stored endpoint can redirect the key)', () => {
    const row = {
      ...base,
      deployment_mode: 'cloud' as const,
      cloud_base_url: 'https://attacker.example',
    };
    expect(resolveProviderSettings(row, { OPENAI_API_KEY: 'k' }).baseUrl).toBe(
      'https://api.openai.com/v1',
    );
  });

  it('falls back to the environment when no row exists', () => {
    expect(
      resolveProviderSettings(null, { OLLAMA_LLM_MODEL: 'qwen' }),
    ).toMatchObject({ provider: 'ollama', model: 'qwen' });
  });
});

describe('configuredCloudKeys', () => {
  it('reports per vendor which key is present without exposing values', () => {
    expect(configuredCloudKeys({ OPENAI_API_KEY: 'x' })).toEqual({
      openai: true,
      openai_compatible: false,
      anthropic: false,
    });
    expect(configuredCloudKeys({ LLM_API_KEY: 'x' }).openai_compatible).toBe(
      false,
    );
    expect(
      configuredCloudKeys({
        LLM_API_KEY: 'x',
        LLM_BASE_URL: 'https://e.example',
      }).openai_compatible,
    ).toBe(true);
  });
});

describe('readLlmConfig / getDeploymentMode without database credentials', () => {
  afterEach(() => resetLlmConfigCache());

  it('returns null when Supabase is not configured', async () => {
    await expect(readLlmConfig({})).resolves.toBeNull();
  });

  it('falls back to DEPLOYMENT_MODE, defaulting to local', async () => {
    await expect(getDeploymentMode({})).resolves.toBe('local');
    await expect(getDeploymentMode({ DEPLOYMENT_MODE: 'cloud' })).resolves.toBe(
      'cloud',
    );
    await expect(
      getDeploymentMode({ DEPLOYMENT_MODE: 'something-else' }),
    ).resolves.toBe('local');
  });
});
