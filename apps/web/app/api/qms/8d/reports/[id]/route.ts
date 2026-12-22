/**
 * PUT /api/qms/8d/reports/:id  Save an 8D report.
 *
 * The body is validated with the application schema; the closure date of D8
 * becomes the report's closed_on. Only the creator or an admin can save; a
 * report the caller cannot edit returns 404. The complaint header (D0:
 * reference, customer, part, received date) is fixed when the report is opened,
 * so the stored header replaces whatever the body sends. Users cannot update
 * reports directly (migration 20261222000800): the service role writes here.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';

const NOT_EDITABLE = 'Report not found, or you cannot edit it.';

const bodySchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Give the report a title of at least 3 characters.')
    .max(200),
  report: EightDReportSchema,
});

function storedComplaintRef(report: unknown): string | null {
  const ref = (report as { complaint?: { reference?: unknown } } | null)
    ?.complaint?.reference;
  return typeof ref === 'string' && ref.trim() ? ref : null;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success)
    return NextResponse.json({ error: 'Unknown report.' }, { status: 404 });

  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'The report has invalid fields.',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }
  const { title } = parsed.data;

  const { data: stored } = await supabase
    .from('eight_d_reports')
    .select('created_by, reference, customer, part, received_on, report')
    .eq('id', id)
    .maybeSingle();
  if (!stored)
    return NextResponse.json({ error: NOT_EDITABLE }, { status: 404 });
  if (stored.created_by !== user.id) {
    const { data: account } = await supabase
      .from('accounts')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (account?.role !== 'admin')
      return NextResponse.json({ error: NOT_EDITABLE }, { status: 404 });
  }

  const report = {
    ...parsed.data.report,
    // The complaint header is fixed at creation; the customer's complaint number lives only in the stored report.
    complaint: {
      reference: storedComplaintRef(stored.report) ?? stored.reference,
      customer: stored.customer,
      part: stored.part,
      receivedOn: stored.received_on,
    },
  };
  const checks = checkEightD(report);
  // A report is closed only when every discipline, D8 included, is complete.
  const closedOn = checks.every((c) => c.complete)
    ? report.d8Closure.closedOn
    : null;

  const { data, error } = await getSupabaseServerAdminClient()
    .from('eight_d_reports')
    .update({ title, report, closed_on: closedOn })
    .eq('id', id)
    .select('id, updated_at');
  if (error)
    return NextResponse.json(
      { error: 'The report could not be saved.' },
      { status: 500 },
    );
  if (!data?.length)
    return NextResponse.json({ error: NOT_EDITABLE }, { status: 404 });
  await recordAudit({
    userId: user.id,
    action: 'eight_d_edit',
    summary: `Saved 8D ${stored.reference}${closedOn ? ' (closed)' : ''}`,
  });
  return NextResponse.json({
    id,
    updatedAt: data[0]!.updated_at,
    checks,
    closedOn,
  });
}
