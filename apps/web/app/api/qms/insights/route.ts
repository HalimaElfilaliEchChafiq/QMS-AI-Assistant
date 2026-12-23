/**
 * Continuous-improvement insights (admin only).
 *
 * POST   drafts recurring themes from 8D reports, open actions and AP High
 *        PFMEA rows; every theme cites at least two of those records.
 * GET    lists the saved insights.
 * DELETE removes one insight.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { createLLMProvider } from '@kit/llm/client';
import {
  MIN_EVIDENCE_PER_INSIGHT,
  buildEvidence,
  draftInsights,
} from '@kit/quality/insights';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import { llmUnavailableResponse } from '~/lib/server/llm-errors';
import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

const RECENT_8D = 25;
const OPEN_ACTIONS = 25;
const RECENT_PFMEA = 10;

function authError(error: unknown) {
  return error instanceof AdminAuthError
    ? NextResponse.json({ error: error.message }, { status: error.status })
    : null;
}

export async function POST() {
  const logger = await getLogger();
  try {
    const user = await verifyAdminForApi();
    const db = getSupabaseServerAdminClient();

    const [eightD, actions, pfmea] = await Promise.all([
      db
        .from('eight_d_reports')
        .select('reference, title, part, report')
        .order('received_on', { ascending: false })
        .limit(RECENT_8D),
      // Ordered by due date; the AP comes from the cited PFMEA row. Called in
      // the admin's own session: the function applies the caller's clearance,
      // and the service role has none, so it would drop every 8D action.
      getSupabaseServerClient().rpc('open_quality_actions').limit(OPEN_ACTIONS),
      db
        .from('pfmea_reports')
        .select('id, process, product, rows')
        .order('created_at', { ascending: false })
        .limit(RECENT_PFMEA),
    ]);
    const readError = eightD.error ?? actions.error ?? pfmea.error;
    if (readError) throw readError;

    const evidence = buildEvidence({
      eightD: eightD.data ?? [],
      actions: (actions.data ?? []).map((a) => ({
        title: a.title,
        process: a.process,
        source: a.source,
        sourceRef: a.source_ref,
        actionPriority: a.action_priority as 'H' | 'M' | 'L' | null,
        dueDate: a.due_date,
      })),
      pfmea: pfmea.data ?? [],
    });
    const scope = {
      eightD: evidence.filter((e) => e.kind === '8d').length,
      actions: evidence.filter((e) => e.kind === 'action').length,
      pfmeaRows: evidence.filter((e) => e.kind === 'pfmea').length,
    };
    if (evidence.length < MIN_EVIDENCE_PER_INSIGHT) {
      return NextResponse.json(
        {
          error:
            'Not enough records yet: add 8D reports, actions or a PFMEA with High-priority rows first.',
          scope,
        },
        { status: 422 },
      );
    }

    const result = await draftInsights(await createLLMProvider(), evidence);
    let saved: unknown[] = [];
    if (result.insights.length > 0) {
      const { data, error } = await db
        .from('continuous_improvement_insights')
        .insert(
          result.insights.map((i) => ({
            theme: i.theme,
            recurring_finding: i.finding,
            recommendation: i.recommendation,
            // A record keeps its PFMEA report id and the actions it already
            // plans next to the label; see storedRecords().
            linked_documents: i.linked.map((label) => {
              const pfmeaId = i.pfmeaIds[label];
              const planned = i.planned[label];
              return pfmeaId || planned
                ? {
                    label,
                    ...(pfmeaId ? { pfmeaId } : {}),
                    ...(planned ? { planned } : {}),
                  }
                : label;
            }),
          })),
        )
        .select(
          'id, theme, recurring_finding, linked_documents, recommendation, created_at',
        );
      if (error) throw error;
      saved = data ?? [];
    }

    await recordAudit({
      userId: user.id,
      action: 'insights_generation',
      summary: `Drafted ${result.insights.length} insights from ${evidence.length} records${result.dropped ? `, ${result.dropped} unsupported themes dropped` : ''}`,
    });
    return NextResponse.json({
      insights: saved,
      scope,
      dropped: result.dropped,
    });
  } catch (error) {
    const denied = authError(error);
    if (denied) return denied;
    const unavailable = llmUnavailableResponse(
      error,
      logger,
      'Insight drafting',
    );
    if (unavailable) return unavailable;
    logger.error({ err: error }, 'Insight drafting failed');
    return NextResponse.json(
      { error: 'Insights could not be drafted' },
      { status: 500 },
    );
  }
}

export async function GET() {
  const logger = await getLogger();
  try {
    await verifyAdminForApi();
    const { data, error } = await getSupabaseServerAdminClient()
      .from('continuous_improvement_insights')
      .select(
        'id, theme, recurring_finding, linked_documents, recommendation, created_at',
      )
      .order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({ insights: data });
  } catch (error) {
    const denied = authError(error);
    if (denied) return denied;
    logger.error({ err: error }, 'Could not list insights');
    return NextResponse.json(
      { error: 'Insights could not be loaded' },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const logger = await getLogger();
  try {
    const user = await verifyAdminForApi();
    const id = z
      .string()
      .uuid()
      .safeParse(request.nextUrl.searchParams.get('id'));
    if (!id.success)
      return NextResponse.json(
        { error: 'A valid insight id is required' },
        { status: 400 },
      );

    const { data, error } = await getSupabaseServerAdminClient()
      .from('continuous_improvement_insights')
      .delete()
      .eq('id', id.data)
      .select('recurring_finding')
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return NextResponse.json({ error: 'Insight not found' }, { status: 404 });

    await recordAudit({
      userId: user.id,
      action: 'insight_deleted',
      summary: `Deleted insight: ${data.recurring_finding}`,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = authError(error);
    if (denied) return denied;
    logger.error({ err: error }, 'Could not delete an insight');
    return NextResponse.json(
      { error: 'The insight could not be deleted' },
      { status: 500 },
    );
  }
}
