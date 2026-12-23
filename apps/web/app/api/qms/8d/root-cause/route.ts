/**
 * POST /api/qms/8d/root-cause  Draft the D4 root-cause analysis of an 8D.
 *
 * Returns occurrence and escape 5-Why chains and an Ishikawa diagram as
 * structured data the user edits. The draft is schema-validated and repaired
 * once; plant documents are searched with the user's own client, so RLS
 * limits the references to documents the user may read. reportId is required
 * and must name a report the caller can edit (checked before retrieval); its
 * criticality is raised to the highest criticality of the references, so the
 * drafted text stays at that clearance, and the response carries the report's
 * new updated_at for the editor's next save.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { createHybridSearch } from '@kit/ingestion/hybrid-search';
import { createLLMProvider } from '@kit/llm/client';
import { draftRootCause } from '@kit/quality/eight-d';
import { eightDLabel } from '@kit/quality/insights';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import {
  canEditEightD,
  highestCriticality,
  raiseEightDCriticality,
} from '~/lib/server/eight-d-access';
import { llmUnavailableResponse } from '~/lib/server/llm-errors';

const REFERENCE_LIMIT = 4;
const MAX_TEXT = 600;

const requestSchema = z.object({
  part: z.string().trim().min(1, 'Name the part.').max(MAX_TEXT),
  problem: z.string().trim().min(1, 'Describe the problem.').max(MAX_TEXT),
  where: z.string().trim().max(MAX_TEXT).optional(),
  howDetected: z.string().trim().max(MAX_TEXT).optional(),
  /**
   * The report being drafted, required: its criticality is raised to that of
   * the references used, so drafted text never exists outside a report kept at
   * that clearance.
   */
  reportId: z.string().uuid(),
  /** updated_at of the version open in the editor; see raiseEightDCriticality. */
  expectedUpdatedAt: z.string().min(1),
});

export async function POST(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = requestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  }

  // Only the report's author or an admin may draft into it: checked before any
  // retrieval, so nobody else receives text drafted from restricted documents.
  const { data: target } = await supabase
    .from('eight_d_reports')
    .select('created_by, reference')
    .eq('id', parsed.data.reportId)
    .maybeSingle();
  if (!target)
    return NextResponse.json({ error: '8D report not found' }, { status: 404 });
  if (!(await canEditEightD(supabase, user.id, target.created_by)))
    return NextResponse.json(
      { error: 'Only the author of this 8D report or an admin can draft it.' },
      { status: 403 },
    );

  const logger = await getLogger();
  try {
    const references = await createHybridSearch(supabase).search(
      `${parsed.data.part} ${parsed.data.problem} root cause control`,
      undefined,
      { limit: REFERENCE_LIMIT },
    );
    const referenceContext = references
      .map((r, i) => `[${i + 1}] ${r.document.title}\n${r.content}`)
      .join('\n\n');
    const llm = await createLLMProvider();
    const draft = await draftRootCause(
      llm,
      { ...parsed.data, referenceContext: referenceContext || undefined },
      request.signal,
    );
    if (!draft.analysis) {
      logger.warn(
        { issues: draft.issues },
        '8D root-cause draft failed validation',
      );
      return NextResponse.json(
        {
          error:
            'The model did not return a valid root-cause analysis. Try again or add detail to the problem description.',
          issues: draft.issues,
        },
        { status: 502 },
      );
    }

    await recordAudit({
      userId: user.id,
      action: '8d_root_cause',
      // Named by its reference, as the other 8D entries are, so the trail links the report.
      summary: `Drafted D4 for ${eightDLabel(target.reference)}: ${parsed.data.part}`,
    });
    const level = highestCriticality(
      references.map((r) => r.document.criticality),
    );
    const raised = await raiseEightDCriticality(
      supabase,
      user.id,
      parsed.data.reportId,
      level ?? 'low',
      parsed.data.expectedUpdatedAt,
    );
    return NextResponse.json({
      analysis: draft.analysis,
      criticality: raised?.criticality ?? null,
      // The raise moves updated_at; the editor saves against this value. Null
      // when the editor's copy was already stale: its next save gets the 409.
      updatedAt: raised?.updatedAt ?? null,
      repairRequested: draft.repairRequested,
      model: llm.model,
      references: references.map((r) => ({
        documentId: r.documentId,
        title: r.document.title,
      })),
    });
  } catch (error) {
    const unavailable = llmUnavailableResponse(
      error,
      logger,
      '8D root-cause draft',
    );
    if (unavailable) return unavailable;
    logger.error({ error }, '8D root-cause draft failed');
    return NextResponse.json(
      { error: 'The root-cause draft failed.' },
      { status: 500 },
    );
  }
}
