import { describe, expect, it } from 'vitest';

import { type LlmConfigRow } from '@kit/llm/client';
import { DisallowedUrlError } from '@kit/llm/url-allowlist';

import { resolveVisionTarget } from '~/lib/server/vision-target';

const config = (localUrl: string): LlmConfigRow => ({
  deployment_mode: 'local',
  local_model: 'qualitypilot/gemma4-e4b-text',
  local_url: localUrl,
  cloud_model: 'gpt-4o-mini',
  cloud_provider: 'openai',
});

describe('resolveVisionTarget', () => {
  it('uses the cloud endpoint with its key in cloud mode', () => {
    expect(
      resolveVisionTarget('cloud', null, {
        VISION_API_KEY: 'sk-test',
        VISION_BASE_URL: 'https://vision.example/v1/',
        VISION_MODEL: 'vision-model',
      }),
    ).toEqual({
      url: 'https://vision.example/v1/chat/completions',
      model: 'vision-model',
      apiKey: 'sk-test',
    });
  });

  it('falls back to the default cloud endpoint and model', () => {
    expect(
      resolveVisionTarget('cloud', null, { VISION_API_KEY: 'sk-test' }),
    ).toEqual({
      url: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test',
    });
  });

  it('has no target in cloud mode without a key, even with a local model set', () => {
    expect(
      resolveVisionTarget('cloud', null, { VISION_LOCAL_MODEL: 'gemma4:e4b' }),
    ).toBeNull();
  });

  it('has no target in local mode without VISION_LOCAL_MODEL', () => {
    expect(
      resolveVisionTarget('local', config('http://127.0.0.1:11434'), {
        VISION_API_KEY: 'sk-test',
      }),
    ).toBeNull();
  });

  it('sends local images to the stored Ollama URL without a key', () => {
    expect(
      resolveVisionTarget('local', config('http://ollama:11434'), {
        VISION_LOCAL_MODEL: 'gemma4:e4b',
        VISION_API_KEY: 'sk-test',
      }),
    ).toEqual({
      url: 'http://ollama:11434/v1/chat/completions',
      model: 'gemma4:e4b',
    });
  });

  it('uses OLLAMA_BASE_URL, then the default, when no config is stored', () => {
    expect(
      resolveVisionTarget('local', null, {
        VISION_LOCAL_MODEL: 'gemma4:e4b',
        OLLAMA_BASE_URL: 'http://host.docker.internal:11434',
      })?.url,
    ).toBe('http://host.docker.internal:11434/v1/chat/completions');
    expect(
      resolveVisionTarget('local', null, { VISION_LOCAL_MODEL: 'gemma4:e4b' })
        ?.url,
    ).toBe('http://127.0.0.1:11434/v1/chat/completions');
  });

  it('refuses a local URL outside the allow-list', () => {
    expect(() =>
      resolveVisionTarget('local', null, {
        VISION_LOCAL_MODEL: 'gemma4:e4b',
        OLLAMA_BASE_URL: 'http://169.254.169.254:11434',
      }),
    ).toThrow(DisallowedUrlError);
  });
});
