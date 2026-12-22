import { NextResponse } from 'next/server';

import { z } from 'zod';

import { resolveProviderSettings } from '@kit/llm/client';
import {
  ProviderConfigError,
  ProviderHttpError,
  ProviderNetworkError,
  createProvider,
} from '@kit/llm/providers';
import { DisallowedUrlError } from '@kit/llm/url-allowlist';

import { llmConfigSchema } from '~/lib/llm-config.schema';
import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

const PING_MAX_TOKENS = 10;

export async function POST(req: Request) {
  try {
    await verifyAdminForApi();
    const body = llmConfigSchema.parse(await req.json());
    // resolveProviderSettings enforces the local URL allow-list before any request (SSRF guard).
    const settings = resolveProviderSettings(body, process.env);
    const response = await createProvider(settings, { maxRetries: 0 }).chat(
      [{ role: 'user', content: 'Ping' }],
      {
        maxTokens: PING_MAX_TOKENS,
      },
    );
    return NextResponse.json({
      success: true,
      model: response.model,
      latencyMs: Math.round(response.latencyMs),
    });
  } catch (error) {
    if (error instanceof AdminAuthError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        {
          error: `Invalid settings: ${error.issues.map((i) => i.path.join('.') || i.message).join(', ')}`,
        },
        { status: 400 },
      );
    }
    if (
      error instanceof DisallowedUrlError ||
      error instanceof ProviderConfigError
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    // Only our own messages reach the client; upstream response bodies are never reflected.
    if (
      error instanceof ProviderHttpError ||
      error instanceof ProviderNetworkError
    ) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    return NextResponse.json(
      { error: 'Connection test failed' },
      { status: 502 },
    );
  }
}
