/**
 * POST /api/qms/audit/program  Plan an internal-audit programme.
 *
 * Deterministic: coverage matrix, risk-based frequency, independent auditor
 * assignment, calendar and per-clause checklists come from @kit/quality and
 * the clause catalogue; no model is involved, so the same request always
 * returns the same programme.
 */
import { NextRequest, NextResponse } from 'next/server';

import {
  AuditProgramRequestSchema,
  planAuditProgram,
  validateProgram,
} from '@kit/quality/audit-program';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

export async function POST(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'The request body must be JSON.' },
      { status: 400 },
    );
  }

  const parsed = AuditProgramRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid audit programme request.',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  const program = planAuditProgram(parsed.data);
  const violations = validateProgram(parsed.data, program);
  if (violations.length > 0) {
    // A planner bug: never return a programme that breaks its own rules.
    const logger = await getLogger();
    logger.error(
      { violations, userId: user.id },
      'Audit programme failed validation',
    );
    return NextResponse.json(
      { error: 'The planned programme failed validation.', violations },
      { status: 500 },
    );
  }
  return NextResponse.json({ program });
}

export type AuditProgramResponse =
  | { program: ReturnType<typeof planAuditProgram> }
  | {
      error: string;
      issues?: Array<{ path: string; message: string }>;
      violations?: string[];
    };
