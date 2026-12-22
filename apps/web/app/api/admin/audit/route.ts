/**
 * -------------------------------------------------------
 * API Route: Admin Audit Trail
 * GET /api/admin/audit
 *
 * Returns audit_trail logs with optional filtering:
 *   - action: filter by action type (e.g. 'document_upload', 'role_change')
 *   - user_id: filter by specific user
 *   - from / to: date range (ISO strings)
 *   - search: full-text search on the `query` column
 *   - page / limit: pagination (default limit=50)
 *   - sort: 'asc' | 'desc' (default 'desc')
 *   - format: 'csv' returns every matching entry (up to CSV_MAX_ROWS) as a
 *     CSV download instead of a JSON page, and records the export itself
 *
 * Server-side admin check via adminOrResponse().
 * -------------------------------------------------------
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { isCalendarDate } from '@kit/quality/pfmea';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

import { todayIso } from '~/components/quality/format';
import { recordAudit } from '~/lib/audit-trail';
import { toCsv } from '~/lib/csv';
import { escapeLike } from '~/lib/like';
import { adminOrResponse } from '~/lib/server/verify-admin-api';

/** Most entries one CSV export returns; the count header says when there were more. */
const CSV_MAX_ROWS = 5000;
const PAGE_MAX_ROWS = 100;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_PAGE_ROWS = 50;
const MAX_SEARCH = 200;

/** A calendar date (YYYY-MM-DD) or an ISO timestamp with its offset. */
const dateOrTimestamp = z.union([
  z.string().regex(DATE_ONLY).refine(isCalendarDate, 'not a calendar date'),
  z.string().datetime({ offset: true }),
]);

const querySchema = z.object({
  format: z.enum(['csv']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  // A larger page is served at the maximum rather than refused.
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_PAGE_ROWS)
    .transform((n) => Math.min(n, PAGE_MAX_ROWS)),
  sort: z.enum(['asc', 'desc']).optional(),
  action: z
    .string()
    .regex(/^[a-z_]{1,64}$/, 'not an action name')
    .optional(),
  user_id: z.string().uuid().optional(),
  from: dateOrTimestamp.optional(),
  to: dateOrTimestamp.optional(),
  search: z.string().trim().max(MAX_SEARCH).optional(),
});

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// GET /api/admin/audit — List audit trail logs
// ---------------------------------------------------------------------------
export async function GET(request: NextRequest) {
  try {
    const admin = await adminOrResponse();
    if (admin.response) return admin.response;
    const user = admin.user;

    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success)
      return NextResponse.json(
        {
          error: `Invalid ${parsed.error.issues[0]?.path.join('.') ?? 'query'}: ${parsed.error.issues[0]?.message ?? 'check the filters'}`,
        },
        { status: 400 },
      );
    const q = parsed.data;
    const csv = q.format === 'csv';
    const page = csv ? 1 : q.page;
    const limit = csv ? CSV_MAX_ROWS : q.limit;
    const offset = (page - 1) * limit;
    const sort = q.sort === 'asc';
    const actionFilter = q.action;
    const userIdFilter = q.user_id;
    const fromDate = q.from;
    // A bare date as the end of the range includes that whole day. Bare dates
    // are UTC days; the audit-trail page sends timestamps, never bare dates.
    const toDate =
      q.to && DATE_ONLY.test(q.to) ? { before: nextDay(q.to) } : q.to;
    const searchQuery = q.search;

    const adminClient = getSupabaseServerAdminClient();

    // Build the query for audit_trail
    let query = adminClient
      .from('audit_trail')
      .select('id, user_id, action, document_id, query, created_at', {
        count: 'exact',
      });

    // Apply filters
    if (actionFilter) {
      query = query.eq('action', actionFilter);
    }

    if (userIdFilter) {
      query = query.eq('user_id', userIdFilter);
    }

    if (fromDate) {
      query = query.gte('created_at', fromDate);
    }

    if (typeof toDate === 'string') {
      query = query.lte('created_at', toDate);
    } else if (toDate) {
      query = query.lt('created_at', toDate.before);
    }

    if (searchQuery) {
      // The words are matched literally: % and _ are not wildcards here.
      query = query.ilike('query', `%${escapeLike(searchQuery)}%`);
    }

    // Order and paginate
    query = query
      .order('created_at', { ascending: sort })
      .range(offset, offset + limit - 1);

    const { data, error, count } = await query;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Resolve user names from accounts table
    // (audit_trail.user_id → auth.users.id = accounts.id)
    const userIds = [
      ...new Set(
        (data || []).map((r) => r.user_id).filter(Boolean) as string[],
      ),
    ];

    let userMap: Record<string, { name: string; email: string | null }> = {};

    if (userIds.length > 0) {
      const { data: accounts } = await adminClient
        .from('accounts')
        .select('id, name, email')
        .in('id', userIds);

      if (accounts) {
        userMap = Object.fromEntries(
          accounts.map((a) => [a.id, { name: a.name, email: a.email }]),
        );
      }
    }

    const documentIds = [
      ...new Set(
        (data || []).map((r) => r.document_id).filter(Boolean) as string[],
      ),
    ];
    const titles: Record<string, string> = {};
    if (documentIds.length > 0) {
      const { data: docs } = await adminClient
        .from('documents')
        .select('id, title')
        .in('id', documentIds);
      for (const d of docs ?? []) titles[d.id] = d.title;
    }

    const logs = (data || []).map((row) => {
      const account = row.user_id ? userMap[row.user_id] : null;
      return {
        id: row.id,
        user_id: row.user_id,
        user_name: account?.name || 'System',
        user_email: account?.email || null,
        action: row.action,
        document_id: row.document_id,
        document_title: row.document_id
          ? (titles[row.document_id] ?? null)
          : null,
        query: row.query,
        created_at: row.created_at,
      };
    });

    if (csv) {
      const body = toCsv(
        ['Time (UTC)', 'Person', 'Email', 'Action', 'Details', 'Document'],
        logs.map((l) => [
          l.created_at,
          l.user_name,
          l.user_email,
          l.action,
          l.query,
          l.document_title,
        ]),
      );
      await recordAudit({
        userId: user.id,
        action: 'audit_trail_export',
        summary: `Exported ${logs.length} of ${count ?? logs.length} audit trail entries as CSV`,
      });
      const day = todayIso();
      return new NextResponse(body, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="audit-trail-${day}.csv"`,
          'X-Total-Count': String(count ?? logs.length),
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json({
      logs,
      pagination: {
        page,
        limit,
        total: count ?? 0,
        totalPages: Math.ceil((count ?? 0) / limit),
      },
    });
  } catch (err) {
    (await getLogger()).error({ err }, 'Listing the audit trail failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}
