/**
 * GET /api/admin/llm-config/models?url=<origin>  Models installed in a local Ollama.
 *
 * Admin only. The URL passes the same allow-list as the connection test before
 * any request is made (SSRF guard, finding A.1b.13), and only the fields the
 * settings page shows are returned.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import {
  DisallowedUrlError,
  assertAllowedLocalLlmUrl,
} from '@kit/llm/url-allowlist';

import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

const TAGS_TIMEOUT_MS = 3000;

const tagsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      size: z.number().optional(),
      details: z
        .object({
          parameter_size: z.string().optional(),
          quantization_level: z.string().optional(),
        })
        .partial()
        .optional(),
    }),
  ),
});

export async function GET(request: NextRequest) {
  try {
    await verifyAdminForApi();
    const origin = assertAllowedLocalLlmUrl(
      request.nextUrl.searchParams.get('url') ?? '',
    );
    const response = await fetch(new URL('/api/tags', origin), {
      signal: AbortSignal.timeout(TAGS_TIMEOUT_MS),
      cache: 'no-store',
      // The allow-list checked the first URL only: never follow a redirect elsewhere.
      redirect: 'error',
    });
    if (!response.ok)
      return NextResponse.json(
        { error: `Ollama answered HTTP ${response.status}.` },
        { status: 502 },
      );
    const parsed = tagsSchema.safeParse(await response.json());
    if (!parsed.success)
      return NextResponse.json(
        { error: 'Ollama returned an unexpected model list.' },
        { status: 502 },
      );
    const models = parsed.data.models
      .map((m) => ({
        name: m.name.replace(/:latest$/, ''),
        sizeBytes: m.size ?? null,
        parameters: m.details?.parameter_size ?? null,
        quantization: m.details?.quantization_level ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ models });
  } catch (error) {
    if (error instanceof AdminAuthError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    if (error instanceof DisallowedUrlError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json(
      { error: 'Ollama could not be reached at this URL.' },
      { status: 502 },
    );
  }
}
