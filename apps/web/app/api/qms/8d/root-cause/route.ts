/**
 * POST /api/qms/8d/root-cause  Draft the D4 root-cause analysis of an 8D.
 *
 * Returns occurrence and escape 5-Why chains and an Ishikawa diagram as
 * structured data the user edits. The draft is schema-validated and repaired
 * once; plant documents are searched with the user's own client, so RLS
 * limits the references to documents the user may read.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { createHybridSearch } from '@kit/ingestion/hybrid-search';
import { createLLMProvider } from '@kit/llm/client';
import {
  ProviderConfigError,
  ProviderHttpError,
  ProviderNetworkError,
} from '@kit/llm/providers';
import { draftRootCause } from '@kit/quality/eight-d';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

const REFERENCE_LIMIT = 4;
const MAX_TEXT = 600;

const requestSchema = z.object({
  part: z.string().trim().min(1, 'Name the part.').max(MAX_TEXT),
  problem: z.string().trim().min(1, 'Describe the problem.').max(MAX_TEXT),
  where: z.string().trim().max(MAX_TEXT).optional(),
  howDetected: z.string().trim().max(MAX_TEXT).optional(),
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

    await supabase
      .from('audit_trail')
      .insert({
        user_id: user.id,
        action: '8d_root_cause',
        query: `8D D4: ${parsed.data.part}`,
      });
    return NextResponse.json({
      analysis: draft.analysis,
      repairRequested: draft.repairRequested,
      model: llm.model,
      references: references.map((r) => ({
        documentId: r.documentId,
        title: r.document.title,
      })),
    });
  } catch (error) {
    if (
      error instanceof ProviderConfigError ||
      error instanceof ProviderHttpError ||
      error instanceof ProviderNetworkError
    ) {
      return NextResponse.json(
        { error: `The language model is unavailable: ${error.message}` },
        { status: 503 },
      );
    }
    logger.error({ error }, '8D root-cause draft failed');
    return NextResponse.json(
      { error: 'The root-cause draft failed.' },
      { status: 500 },
    );
  }
}
