import { NextResponse } from 'next/server';

import { z } from 'zod';

import { configuredCloudKeys } from '@kit/llm/client';
import {
  DisallowedUrlError,
  assertAllowedLocalLlmUrl,
} from '@kit/llm/url-allowlist';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

import { recordAudit } from '~/lib/audit-trail';
import { llmConfigSchema } from '~/lib/llm-config.schema';
import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

const CONFIG_COLUMNS =
  'deployment_mode, local_model, local_url, cloud_model, cloud_provider, updated_at';

function errorResponse(error: unknown) {
  if (error instanceof AdminAuthError)
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  if (error instanceof DisallowedUrlError)
    return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof z.ZodError)
    return NextResponse.json(
      { error: 'Invalid configuration', issues: error.issues },
      { status: 400 },
    );
  return NextResponse.json(
    { error: 'Failed to process LLM configuration' },
    { status: 500 },
  );
}

export async function GET() {
  try {
    await verifyAdminForApi();
    const { data, error } = await getSupabaseServerAdminClient()
      .from('llm_config')
      .select(CONFIG_COLUMNS)
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json({ ...data, cloud_keys: configuredCloudKeys() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const user = await verifyAdminForApi();
    const body = llmConfigSchema.parse(await req.json());
    const local_url = assertAllowedLocalLlmUrl(body.local_url);
    const { data, error } = await getSupabaseServerAdminClient()
      .from('llm_config')
      .update({ ...body, local_url, updated_at: new Date().toISOString() })
      .eq('id', 1)
      .select(CONFIG_COLUMNS)
      .single();
    if (error) throw error;
    await recordAudit({
      userId: user.id,
      action: 'llm_config_update',
      summary: `Model settings: ${body.deployment_mode}, ${body.deployment_mode === 'local' ? body.local_model : `${body.cloud_provider} ${body.cloud_model}`}`,
    });
    return NextResponse.json({
      success: true,
      config: { ...data, cloud_keys: configuredCloudKeys() },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
