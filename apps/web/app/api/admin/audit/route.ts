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
 * Server-side admin check via verifyAdmin().
 * -------------------------------------------------------
 */
import { NextRequest, NextResponse } from 'next/server';

import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import { toCsv } from '~/lib/csv';

/** Most entries one CSV export returns; the count header says when there were more. */
const CSV_MAX_ROWS = 5000;
const PAGE_MAX_ROWS = 100;

// ---------------------------------------------------------------------------
// Admin check helper (same pattern as other admin APIs)
// ---------------------------------------------------------------------------
async function verifyAdmin() {
  const userClient = getSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await userClient.auth.getUser();
  if (error || !user) return null;

  const adminClient = getSupabaseServerAdminClient();
  const { data: account } = await adminClient
    .from('accounts')
    .select('role')
    .eq('id', user.id)
    .single();

  if (!account || account.role !== 'admin') return null;
  return user;
}

// ---------------------------------------------------------------------------
// GET /api/admin/audit — List audit trail logs
// ---------------------------------------------------------------------------
export async function GET(request: NextRequest) {
  try {
    const user = await verifyAdmin();
    if (!user) {
      return NextResponse.json(
        { error: 'Forbidden — admin access required' },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);

    // Pagination
    const csv = searchParams.get('format') === 'csv';
    const page = csv
      ? 1
      : Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = csv
      ? CSV_MAX_ROWS
      : Math.min(
          PAGE_MAX_ROWS,
          Math.max(1, parseInt(searchParams.get('limit') || '50', 10)),
        );
    const offset = (page - 1) * limit;

    // Sort direction
    const sort = searchParams.get('sort') === 'asc' ? true : false;

    // Filters
    const actionFilter = searchParams.get('action');
    const userIdFilter = searchParams.get('user_id');
    const fromDate = searchParams.get('from');
    const toDate = searchParams.get('to');
    const searchQuery = searchParams.get('search');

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

    if (toDate) {
      query = query.lte('created_at', toDate);
    }

    if (searchQuery) {
      query = query.ilike('query', `%${searchQuery}%`);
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
      const day = new Date().toISOString().slice(0, 10);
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
