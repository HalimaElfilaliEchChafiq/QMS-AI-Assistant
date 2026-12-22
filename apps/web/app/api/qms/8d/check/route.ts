/**
 * POST /api/qms/8d/check  Check an 8D report discipline by discipline.
 *
 * Deterministic: returns, for D1-D8, whether the discipline is complete and
 * what is missing, using the rules in @kit/quality/eight-d.
 */
import { NextRequest, NextResponse } from 'next/server';

import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

export async function POST(request: NextRequest) {
  const {
    data: { user },
  } = await getSupabaseServerClient().auth.getUser();
  if (!user)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = EightDReportSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid 8D report.',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }
  return NextResponse.json({
    report: parsed.data,
    checks: checkEightD(parsed.data),
  });
}
