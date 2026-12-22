/**
 * PUT /api/qms/8d/reports/:id  Save an 8D report.
 *
 * The body is validated with the application schema; the closure date of D8
 * becomes the report's closed_on. Only the creator or an admin can save; a
 * report the caller cannot edit returns 404. The complaint header (D0:
 * reference, customer, part, received date) is fixed when the report is opened,
 * so the stored header replaces whatever the body sends. A body with the
 * updatedAt of an older version returns 409 instead of overwriting a newer save. Users cannot update
 * reports directly (migration 20261222000800): the service role writes here.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import {
  EightDReportSchema,
  checkEightD,
  futureDates,
} from '@kit/quality/eight-d';
import { eightDLabel } from '@kit/quality/insights';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { todayIso } from '~/components/quality/format';
import { recordAudit } from '~/lib/audit-trail';
import { canEditEightD } from '~/lib/server/eight-d-access';

const NOT_EDITABLE = 'Report not found, or you cannot edit it.';
const STALE =
  'Someone saved this report after you opened it. Reload the page to see their changes, then edit again.';

const bodySchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Give the report a title of at least 3 characters.')
    .max(200),
  report: EightDReportSchema,
  /** updated_at of the version the editor started from; a newer stored version returns 409. */
  updatedAt: z.string().min(1).optional(),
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
    .select(
      'created_by, reference, customer, part, received_on, report, updated_at',
    )
    .eq('id', id)
    .maybeSingle();
  if (!stored)
    return NextResponse.json({ error: NOT_EDITABLE }, { status: 404 });
  if (!(await canEditEightD(supabase, user.id, stored.created_by)))
    return NextResponse.json({ error: NOT_EDITABLE }, { status: 404 });
  if (
    parsed.data.updatedAt &&
    Date.parse(parsed.data.updatedAt) !== Date.parse(stored.updated_at)
  )
    return NextResponse.json({ error: STALE }, { status: 409 });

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
  const future = futureDates(report, todayIso());
  if (future.length)
    return NextResponse.json(
      { error: 'Some dates are in the future.', issues: future },
      { status: 400 },
    );
  const checks = checkEightD(report);
  // A report is closed only when every discipline, D8 included, is complete.
  const closedOn = checks.every((c) => c.complete)
    ? report.d8Closure.closedOn
    : null;

  const { data, error } = await getSupabaseServerAdminClient()
    .from('eight_d_reports')
    .update({ title, report, closed_on: closedOn })
    .eq('id', id)
    // Conditional on the version read above: a save that raced another one fails instead of overwriting it.
    .eq('updated_at', stored.updated_at)
    .select('id, updated_at');
  if (error)
    return NextResponse.json(
      { error: 'The report could not be saved.' },
      { status: 500 },
    );
  if (!data?.length)
    return NextResponse.json({ error: STALE }, { status: 409 });
  await recordAudit({
    userId: user.id,
    action: 'eight_d_edit',
    summary: `Saved ${eightDLabel(stored.reference)}${closedOn ? ' (closed)' : ''}`,
  });
  return NextResponse.json({
    id,
    updatedAt: data[0]!.updated_at,
    checks,
    closedOn,
  });
}
