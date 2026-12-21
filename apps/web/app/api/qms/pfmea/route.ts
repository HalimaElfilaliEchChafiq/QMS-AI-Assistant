/**
 * POST /api/qms/pfmea  Generate a PFMEA as validated, structured rows.
 * GET  /api/qms/pfmea  List PFMEA reports (own reports; administrators see all).
 *
 * The model proposes failure chains as JSON constrained by a JSON schema. The
 * rows are validated with Zod and repaired deterministically where safe; the
 * Action Priority of every row is computed by @kit/quality from the configured
 * AP table (AP_TABLE_PATH or the table reconstructed from public sources). Any
 * AP the model might produce is ignored.
 */

import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { HybridSearch } from '@kit/ingestion/hybrid-search';
import { createLLMProvider } from '@kit/llm/client';
import { parseJsonAnswer } from '@kit/llm/providers';
import { getConfiguredApTable } from '@kit/quality/ap-table-loader';
import { PFMEA_DRAFT_JSON_SCHEMA, type PfmeaRow, validatePfmeaRows } from '@kit/quality/pfmea';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import type { Json } from '~/lib/database.types';

const REFERENCE_LIMIT = 6;
const MAX_DEFECTS = 20;
const MAX_TEXT = 500;

const requestSchema = z.object({
  process: z.string().trim().min(1, 'Process name is required').max(MAX_TEXT),
  product: z.string().trim().min(1, 'Product name is required').max(MAX_TEXT),
  defects: z
    .array(z.object({ description: z.string().trim().max(MAX_TEXT), severity: z.string().trim().max(MAX_TEXT).optional() }))
    .transform((defects) => defects.filter((d) => d.description.length > 0))
    .pipe(z.array(z.any()).min(1, 'At least one defect is required').max(MAX_DEFECTS)),
});

const SYSTEM_PROMPT = `You are a process quality engineer preparing a PFMEA following the AIAG-VDA seven-step approach.
For each known defect, describe one or more failure chains: process step, process function, failure mode,
failure effect, failure cause, current prevention control, current detection control, and integer ratings
from 1 to 10 for severity, occurrence and detection.
Use the reference excerpts only as background on the organisation's processes; do not invent document names.
Do not compute Action Priority or RPN; they are computed by the application.
Answer with JSON that matches the provided schema.`;

/** Deterministic Markdown summary kept for exports and older clients. */
function rowsToMarkdown(rows: readonly PfmeaRow[]): string {
  const header = '| Step | Failure mode | Effect | Cause | Prevention | Detection control | S | O | D | AP |';
  const divider = '|---|---|---|---|---|---|---|---|---|---|';
  const escape = (value: string) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const body = rows.map((r) =>
    `| ${[r.processStep, r.failureMode, r.failureEffect, r.failureCause, r.preventionControl, r.detectionControl].map(escape).join(' | ')} | ${r.severity} | ${r.occurrence} | ${r.detection} | ${r.actionPriority} |`,
  );
  return [header, divider, ...body].join('\n');
}

export async function POST(request: NextRequest) {
  const logger = await getLogger();
  try {
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = requestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
    }
    const { process: processName, product } = parsed.data;
    const defects = parsed.data.defects as Array<{ description: string; severity?: string }>;

    // Reference excerpts are searched with the user's own client, so RLS limits
    // them to documents the user is cleared to read.
    const search = new HybridSearch(supabase);
    const references = await search.search(`PFMEA ${processName} ${product} failure modes controls`, undefined, {
      limit: REFERENCE_LIMIT,
    });
    const referenceContext = references
      .map((r, i) => `[${i + 1}] ${r.document.title}\n${r.content}`)
      .join('\n\n');

    const defectList = defects
      .map((d, i) => `${i + 1}. ${d.description}${d.severity ? ` (reported severity: ${d.severity})` : ''}`)
      .join('\n');

    const llm = await createLLMProvider();
    const answer = await llm.chat(
      [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Process: ${processName}\nProduct: ${product}\n\nKnown defects:\n${defectList}\n\nReference excerpts:\n${referenceContext || '(none found)'}`,
        },
      ],
      { jsonSchema: PFMEA_DRAFT_JSON_SCHEMA },
    );

    const draft = parseJsonAnswer(answer.content);
    const rawRows =
      draft && typeof draft === 'object' && Array.isArray((draft as { rows?: unknown }).rows)
        ? ((draft as { rows: unknown[] }).rows)
        : [];
    const apTable = getConfiguredApTable();
    const validation = validatePfmeaRows(rawRows, apTable);

    if (validation.rows.length === 0) {
      logger.warn({ rawRowCount: rawRows.length, issues: validation.invalid.slice(0, 3) }, 'PFMEA generation produced no valid rows');
      return NextResponse.json(
        { error: 'The model did not return any valid PFMEA rows. Try again or rephrase the defects.' },
        { status: 502 },
      );
    }

    const templateIds = references.map((r) => ({ documentId: r.documentId, title: r.document.title }));
    const { data: report, error: insertError } = await supabase
      .from('pfmea_reports')
      .insert({
        user_id: user.id,
        process: processName,
        product,
        defects: defects as Json,
        generated_content: rowsToMarkdown(validation.rows),
        template_ids: templateIds,
        rows: validation.rows as unknown as Json,
        invalid_rows: validation.invalid as unknown as Json,
        ap_table_id: apTable.id,
      })
      .select('id, created_at')
      .single();
    if (insertError) throw insertError;

    await supabase.from('audit_trail').insert({
      user_id: user.id,
      action: 'pfmea_generation',
      query: `PFMEA: ${processName} / ${product}`,
    });

    return NextResponse.json({
      success: true,
      report: {
        id: report.id,
        process: processName,
        product,
        defects,
        rows: validation.rows,
        invalidRows: validation.invalid,
        repairedIndexes: validation.repairedIndexes,
        firstPassValidRate: validation.firstPassValidRate,
        apTableId: apTable.id,
        apStatement: apTable.statement,
        templateIds,
        createdAt: report.created_at,
      },
    });
  } catch (error) {
    logger.error({ error }, 'PFMEA generation failed');
    return NextResponse.json({ error: 'PFMEA generation failed' }, { status: 500 });
  }
}

export async function GET() {
  const logger = await getLogger();
  try {
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // RLS returns the user's own reports, and every report for administrators.
    const { data, error } = await supabase
      .from('pfmea_reports')
      .select('id, process, product, defects, generated_content, template_ids, rows, ap_table_id, created_at')
      .order('created_at', { ascending: false });
    if (error) throw error;

    return NextResponse.json({ reports: data ?? [], apStatement: getConfiguredApTable().statement });
  } catch (error) {
    logger.error({ error }, 'Listing PFMEA reports failed');
    return NextResponse.json({ error: 'Could not load PFMEA reports' }, { status: 500 });
  }
}
