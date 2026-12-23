/**
 * GET  /api/admin/embeddings/reindex  Registered models, the active one, recent jobs, and
 *      how many chunks are embedded with the active model.
 * POST /api/admin/embeddings/reindex  Optionally queue a switch to another model
 *      ({ "targetModelId": "..." }), then run the re-index worker until the open
 *      job is done. The new model becomes active only when every chunk uses it.
 *
 * The worker runs inside the request, which suits the corpus sizes this tool
 * is built for (thousands of chunks). Progress is stored on the job row, so a
 * request that times out can be repeated and continues where it stopped.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { runReindexJob, safeIngestionMessage } from '@kit/ingestion/pipeline';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

export const maxDuration = 300;

const bodySchema = z
  .object({ targetModelId: z.string().trim().min(1).max(200).optional() })
  .strict();

const SWITCH_ERRORS: Record<string, { status: number; message: string }> = {
  '42501': { status: 403, message: 'Admin access required' },
  P0002: { status: 404, message: 'Unknown embedding model' },
  '55006': {
    status: 409,
    message: 'A re-index job is already open; run it to completion first.',
  },
};

export async function GET() {
  try {
    await verifyAdminForApi();
    const db = getSupabaseServerAdminClient();
    const [models, jobs] = await Promise.all([
      db
        .from('embedding_models')
        .select('id, provider, model, dimension, is_active')
        .order('id'),
      db
        .from('reindex_jobs')
        .select(
          'id, target_model_id, status, total_chunks, done_chunks, error, created_at, updated_at',
        )
        .order('id', { ascending: false })
        .limit(10),
    ]);
    if (models.error) throw models.error;
    if (jobs.error) throw jobs.error;
    const active = models.data.find((m) => m.is_active);
    const [all, onActive] = await Promise.all([
      db.from('document_chunks').select('id', { count: 'exact', head: true }),
      active
        ? db
            .from('document_chunks')
            .select('id', { count: 'exact', head: true })
            .eq('embedding_model_id', active.id)
        : Promise.resolve({ count: 0, error: null }),
    ]);
    if (all.error) throw all.error;
    if (onActive.error) throw onActive.error;
    return NextResponse.json({
      models: models.data,
      jobs: jobs.data,
      chunks: { total: all.count ?? 0, onActiveModel: onActive.count ?? 0 },
    });
  } catch (error) {
    if (error instanceof AdminAuthError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    return NextResponse.json(
      { error: 'Could not read the embedding registry' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const logger = await getLogger();
  try {
    const user = await verifyAdminForApi();
    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success)
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

    if (parsed.data.targetModelId) {
      // Queued with the admin's own session: the function re-checks the role.
      const { error } = await getSupabaseServerClient().rpc(
        'request_embedding_model_switch',
        {
          target_model_id: parsed.data.targetModelId,
        },
      );
      if (error) {
        const mapped = error.code ? SWITCH_ERRORS[error.code] : undefined;
        if (mapped)
          return NextResponse.json(
            { error: mapped.message },
            { status: mapped.status },
          );
        throw error;
      }
      // Recorded when queued, so a switch is in the trail even if the worker fails.
      await recordAudit({
        userId: user.id,
        action: 'embedding_reindex',
        summary: `Requested a switch of the embedding model to ${parsed.data.targetModelId}`,
      });
    }

    try {
      const progress = await runReindexJob(getSupabaseServerAdminClient());
      // A model switch changes what every answer is retrieved from: it belongs in the trail.
      if (progress)
        await recordAudit({
          userId: user.id,
          action: 'embedding_reindex',
          summary: `Re-indexed ${progress.done} of ${progress.total} passages with ${progress.targetModelId}`,
        });
      return NextResponse.json({ success: true, job: progress });
    } catch (workerError) {
      logger.error({ err: workerError }, 'Re-index worker failed');
      await recordAudit({
        userId: user.id,
        action: 'embedding_reindex',
        summary: `Re-index failed: ${safeIngestionMessage(workerError)}`,
      });
      return NextResponse.json(
        {
          success: false,
          error: `Re-index failed: ${safeIngestionMessage(workerError)}`,
        },
        { status: 502 },
      );
    }
  } catch (error) {
    if (error instanceof AdminAuthError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    logger.error({ err: error }, 'Re-index request failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}
