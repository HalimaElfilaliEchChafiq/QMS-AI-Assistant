/**
 * PUT /api/qms/8d/reports/:id  Save an 8D report.
 *
 * The body is validated with the application schema; the closure date of D8
 * becomes the report's closed_on. Only the creator or an admin can save
 * (row-level security); a save that matches no row returns 404.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { EightDReportSchema, checkEightD } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

const bodySchema = z.object({
  title: z.string().trim().min(3, 'Give the report a title of at least 3 characters.').max(200),
  report: EightDReportSchema,
});

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Unknown report.' }, { status: 404 });

  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'The report has invalid fields.', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      { status: 400 },
    );
  }
  const { title, report } = parsed.data;
  const checks = checkEightD(report);
  // A report is closed only when every discipline, D8 included, is complete.
  const closedOn = checks.every((c) => c.complete) ? report.d8Closure.closedOn : null;

  const { data, error } = await supabase
    .from('eight_d_reports')
    .update({
      title,
      customer: report.complaint.customer,
      part: report.complaint.part,
      received_on: report.complaint.receivedOn,
      report,
      closed_on: closedOn,
    })
    .eq('id', id)
    .select('id, updated_at');
  if (error) return NextResponse.json({ error: 'The report could not be saved.' }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: 'Report not found, or you cannot edit it.' }, { status: 404 });
  return NextResponse.json({ id, updatedAt: data[0]!.updated_at, checks, closedOn });
}
