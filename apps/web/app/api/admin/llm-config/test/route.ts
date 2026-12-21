import { NextResponse } from 'next/server';

import { z } from 'zod';

import { resolveProviderSettings } from '@kit/llm/client';
import { createProvider } from '@kit/llm/providers';
import { DisallowedUrlError } from '@kit/llm/url-allowlist';

import { llmConfigSchema } from '~/lib/llm-config.schema';
import { AdminAuthError, verifyAdminForApi } from '~/lib/server/verify-admin-api';

const PING_MAX_TOKENS = 10;

export async function POST(req: Request) {
  try {
    await verifyAdminForApi();
    const body = llmConfigSchema.parse(await req.json());
    // resolveProviderSettings enforces the local URL allow-list before any request (SSRF guard).
    const settings = resolveProviderSettings({ ...body, cloud_base_url: body.cloud_base_url ?? null }, process.env);
    const response = await createProvider(settings, { maxRetries: 0 }).chat([{ role: 'user', content: 'Ping' }], {
      maxTokens: PING_MAX_TOKENS,
    });
    return NextResponse.json({ success: true, model: response.model, latencyMs: Math.round(response.latencyMs) });
  } catch (error) {
    if (error instanceof AdminAuthError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof DisallowedUrlError || error instanceof z.ZodError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Connection test failed' }, { status: 502 });
  }
}
