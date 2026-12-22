/**
 * POST /api/qms/audit/programs  Plan an audit programme and save it.
 *
 * The programme is planned on the server by @kit/quality (deterministic, no
 * model) and validated against its own rules before it is stored, so a saved
 * programme is always one the planner produced from the saved request.
 * Saved programmes are immutable; re-planning saves a new one. Users cannot
 * insert programmes directly (migration 20261222000800): the service role writes
 * here, after authentication and validation.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import {
  AuditProgramRequestSchema,
  planAuditProgram,
  validateProgram,
} from '@kit/quality/audit-program';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import type { Json } from '~/lib/database.types';

const bodySchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Give the programme a title of at least 3 characters.')
    .max(200),
  request: AuditProgramRequestSchema,
});

export async function POST(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      {
        error: issue
          ? `${issue.path.join(' ')}: ${issue.message}`
          : 'Invalid request.',
      },
      { status: 400 },
    );
  }

  const program = planAuditProgram(parsed.data.request);
  const violations = validateProgram(parsed.data.request, program);
  if (violations.length > 0) {
    (await getLogger()).error(
      { violations, userId: user.id },
      'Audit programme failed validation',
    );
    return NextResponse.json(
      { error: 'The planned programme failed validation.', violations },
      { status: 500 },
    );
  }

  const { data, error } = await getSupabaseServerAdminClient()
    .from('audit_programs')
    .insert({
      created_by: user.id,
      title: parsed.data.title,
      standard: parsed.data.request.standard,
      request: parsed.data.request as unknown as Json,
      program: program as unknown as Json,
    })
    .select('id')
    .single();
  if (error)
    return NextResponse.json(
      { error: 'The programme could not be saved.' },
      { status: 500 },
    );
  await recordAudit({
    userId: user.id,
    action: 'audit_program_plan',
    summary: `Planned ${parsed.data.title} (${program.audits.length} audits)`,
  });
  return NextResponse.json({
    id: data.id,
    audits: program.audits.length,
    issues: program.issues.length,
  });
}
