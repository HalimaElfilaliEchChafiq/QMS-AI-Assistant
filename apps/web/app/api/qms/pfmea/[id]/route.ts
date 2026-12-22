/**
 * PUT /api/qms/pfmea/:id  Save the edited rows of a PFMEA report.
 *
 * Users have no UPDATE grant on pfmea_reports, so a stored Action Priority is
 * always one this server computed. The route reads the report with the
 * user's own client first: row-level security limits that read to the owner
 * and administrators, the same people allowed to edit. Rows are validated
 * with the PFMEA schema and AP is recomputed with the configured table; any
 * AP in the request is ignored. The last save wins.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { getConfiguredApTable } from '@kit/quality/ap-table-loader';
import {
  futureCompletionIssues,
  validatePfmeaRows,
  withRowIds,
} from '@kit/quality/pfmea';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { todayIso } from '~/components/quality/format';
import { recordAudit } from '~/lib/audit-trail';
import type { Json } from '~/lib/database.types';
import { rowsToMarkdown } from '~/lib/pfmea-grid';

const MAX_ROWS = 200;

const bodySchema = z.object({
  rows: z
    .array(z.unknown())
    .min(1, 'A PFMEA needs at least one row.')
    .max(MAX_ROWS, `A PFMEA can hold at most ${MAX_ROWS} rows.`),
});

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
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );

  const { data: visible, error: readError } = await supabase
    .from('pfmea_reports')
    .select('id, process, product')
    .eq('id', id)
    .maybeSingle();
  if (readError)
    return NextResponse.json(
      { error: 'The report could not be loaded.' },
      { status: 500 },
    );
  if (!visible)
    return NextResponse.json(
      { error: 'Report not found, or you cannot edit it.' },
      { status: 404 },
    );

  const apTable = getConfiguredApTable();
  const validation = validatePfmeaRows(parsed.data.rows, apTable);
  if (validation.invalid.length > 0) {
    return NextResponse.json(
      {
        error: `${validation.invalid.length} row${validation.invalid.length === 1 ? '' : 's'} failed validation.`,
        issues: validation.invalid.flatMap((r) => r.issues),
      },
      { status: 400 },
    );
  }

  const future = futureCompletionIssues(validation.rows, todayIso());
  if (future.length > 0)
    return NextResponse.json(
      { error: future[0]!.message, issues: future },
      { status: 400 },
    );

  // Rows keep their id across saves, so an action that cites a row still finds it.
  const rows = withRowIds(validation.rows);
  const { error } = await getSupabaseServerAdminClient()
    .from('pfmea_reports')
    .update({
      rows: rows as unknown as Json,
      invalid_rows: [] as Json,
      generated_content: rowsToMarkdown(rows),
      ap_table_id: apTable.id,
    })
    .eq('id', id);
  if (error) {
    (await getLogger()).error({ error, id }, 'Saving PFMEA rows failed');
    return NextResponse.json(
      { error: 'The report could not be saved.' },
      { status: 500 },
    );
  }
  await recordAudit({
    userId: user.id,
    action: 'pfmea_edit',
    summary: `Saved PFMEA ${visible.process} / ${visible.product} (${rows.length} rows)`,
  });
  return NextResponse.json({
    id,
    rows,
    apTableId: apTable.id,
  });
}
