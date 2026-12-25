/**
 * POST /api/qms/8d/reports  Open an 8D report for a customer complaint.
 *
 * Creates the report with the complaint header (D0) filled in; the user
 * completes D1-D8 on the report page. Users cannot insert reports directly
 * (migration 20261222000800): the service role writes here, with the caller as
 * creator, after authentication and validation.
 */
import { NextRequest, NextResponse } from 'next/server';

import { EightDReportSchema, futureDates } from '@kit/quality/eight-d';
import { eightDLabel } from '@kit/quality/insights';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { todayIso } from '~/components/quality/format';
import { recordAudit } from '~/lib/audit-trail';
import { newEightDSchema } from '~/lib/eight-d-forms';

export async function POST(request: NextRequest) {
  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = newEightDSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  const { reference, complaintRef, title, customer, part, receivedOn } =
    parsed.data;

  const report = EightDReportSchema.parse({
    complaint: {
      reference: complaintRef ?? reference,
      customer,
      part,
      receivedOn,
    },
    d1Team: {},
    d2Problem: { what: title },
    d7Prevention: {},
    d8Closure: {},
  });
  const future = futureDates(report, todayIso());
  if (future.length)
    return NextResponse.json({ error: future[0]!.message }, { status: 400 });
  const { data, error } = await getSupabaseServerAdminClient()
    .from('eight_d_reports')
    .insert({
      created_by: user.id,
      reference,
      title,
      customer,
      part,
      received_on: receivedOn,
      report,
    })
    .select('id')
    .single();
  if (error) {
    // 8D numbers are unique plant-wide, so a taken number is refused; the
    // answer says nothing about the report that holds it, which the user may
    // not be cleared to read.
    const duplicate = error.code === '23505';
    return NextResponse.json(
      {
        error: duplicate
          ? 'This 8D number is already in use. Choose another number.'
          : 'The report could not be created.',
      },
      { status: duplicate ? 409 : 500 },
    );
  }
  await recordAudit({
    userId: user.id,
    action: 'eight_d_create',
    summary: `Opened ${eightDLabel(reference)}: ${title}`,
  });
  return NextResponse.json({ id: data.id }, { status: 201 });
}
