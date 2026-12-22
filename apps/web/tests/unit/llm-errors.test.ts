import { describe, expect, it, vi } from 'vitest';

import {
  ProviderConfigError,
  ProviderHttpError,
  ProviderNetworkError,
} from '@kit/llm/providers';

import { llmUnavailableResponse } from '../../lib/server/llm-errors';

const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never;

async function body(res: Response | null) {
  return ((await res!.json()) as { error: string }).error;
}

describe('llmUnavailableResponse', () => {
  it('never sends the provider message, which names server settings', async () => {
    const res = llmUnavailableResponse(
      new ProviderConfigError('OPENAI_API_KEY is required for openai'),
      logger,
      'Test',
    );
    expect(res?.status).toBe(503);
    const text = await body(res);
    expect(text).not.toMatch(/OPENAI|API_KEY/);
    expect(text).toMatch(/not configured/);
  });

  it('answers an unreachable model with 503 and a model error with 502', async () => {
    const network = llmUnavailableResponse(
      new ProviderNetworkError('ollama', true),
      logger,
      'Test',
    );
    expect(network?.status).toBe(503);
    expect(await body(network)).not.toMatch(/ollama/i);
    const http = llmUnavailableResponse(
      new ProviderHttpError(
        'openai_compatible',
        429,
        'rate limited: key sk-...',
      ),
      logger,
      'Test',
    );
    expect(http?.status).toBe(502);
    expect(await body(http)).not.toMatch(/sk-|openai/);
  });

  it('returns null for any other error', () => {
    expect(
      llmUnavailableResponse(new Error('boom'), logger, 'Test'),
    ).toBeNull();
  });
});
