/**
 * /api/admin/audit: admins only; the CSV export returns every matching entry
 * as an attachment, neutralises formulas, and is itself recorded.
 */
import { NextRequest } from 'next/server';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loggerModule } from './supabase-mock';

const db = vi.hoisted(() => ({
  user: { id: 'admin-1' } as { id: string } | null,
  role: 'admin',
  entries: [] as Array<Record<string, unknown>>,
  ranges: [] as Array<[number, number]>,
  audits: [] as Array<{ action: string; summary: string }>,
  filters: [] as Array<[string, string, unknown]>,
}));

vi.mock('@kit/shared/logger', () => loggerModule);
vi.mock('~/lib/audit-trail', () => ({
  recordAudit: async (entry: { action: string; summary: string }) => {
    db.audits.push(entry);
  },
}));
vi.mock('@kit/supabase/server-client', () => ({
  getSupabaseServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: db.user }, error: null }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: { role: db.role }, error: null }),
        }),
      }),
    }),
  }),
}));
vi.mock('@kit/supabase/server-admin-client', () => ({
  getSupabaseServerAdminClient: () => ({
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          db.filters.push(['eq', column, value]);
          return builder;
        },
        gte: (column: string, value: unknown) => {
          db.filters.push(['gte', column, value]);
          return builder;
        },
        lte: (column: string, value: unknown) => {
          db.filters.push(['lte', column, value]);
          return builder;
        },
        lt: (column: string, value: unknown) => {
          db.filters.push(['lt', column, value]);
          return builder;
        },
        ilike: (column: string, value: unknown) => {
          db.filters.push(['ilike', column, value]);
          return builder;
        },
        in: async () => ({
          data:
            table === 'accounts'
              ? [{ id: 'u-1', name: 'Priya Nair', email: 'priya@example.test' }]
              : [],
          error: null,
        }),
        order: () => builder,
        single: async () => ({ data: { role: db.role }, error: null }),
        range: async (from: number, to: number) => {
          db.ranges.push([from, to]);
          return {
            data: db.entries,
            error: null,
            count: db.entries.length,
          };
        },
      };
      return builder;
    },
  }),
}));

const { GET } = await import('../../app/api/admin/audit/route');

const request = (query: string) =>
  new NextRequest(`http://localhost/api/admin/audit?${query}`);

beforeEach(() => {
  db.user = { id: 'admin-1' };
  db.role = 'admin';
  db.ranges = [];
  db.audits = [];
  db.filters = [];
  db.entries = [
    {
      id: 'e-1',
      user_id: 'u-1',
      action: 'chat_query',
      document_id: null,
      query: '=HYPERLINK("http://example.test"), leak test',
      created_at: '2026-12-22T09:00:00Z',
    },
  ];
});

describe('GET /api/admin/audit', () => {
  it('refuses a user who is not an admin', async () => {
    db.role = 'user';
    expect((await GET(request(''))).status).toBe(403);
    db.user = null;
    expect((await GET(request(''))).status).toBe(401);
  });

  it('caps a JSON page at 100 entries', async () => {
    await GET(request('page=2&limit=500'));
    expect(db.ranges).toEqual([[100, 199]]);
  });

  it('refuses malformed paging, ids and dates before querying', async () => {
    for (const query of [
      'page=abc',
      'page=0',
      'limit=-5',
      'user_id=not-a-uuid',
      'from=2026-02-31',
      'to=yesterday',
      'action=DROP%20TABLE',
    ]) {
      const res = await GET(request(query));
      expect(res.status, query).toBe(400);
    }
    expect(db.ranges).toEqual([]);
  });

  it('matches search text literally and includes the whole end day', async () => {
    await GET(
      request(
        'search=100%25_done*&from=2026-12-01T00:00:00.000Z&to=2026-12-22',
      ),
    );
    expect(db.filters).toEqual(
      expect.arrayContaining([
        ['ilike', 'query', '%100\\%\\_done_%'],
        ['gte', 'created_at', '2026-12-01T00:00:00.000Z'],
        ['lt', 'created_at', '2026-12-23'],
      ]),
    );
  });

  it('exports every matching entry as a CSV attachment and records the export', async () => {
    const res = await GET(request('format=csv&page=3&limit=10'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="audit-trail-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    // From the first entry, whatever page was asked for.
    expect(db.ranges).toEqual([[0, 4999]]);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // UTF-8 byte order mark, so Excel reads accents correctly.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const body = new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes);
    expect(body.split('\r\n')[0]).toBe(
      'Time (UTC),Person,Email,Action,Details,Document',
    );
    expect(body).toContain(
      `2026-12-22T09:00:00Z,Priya Nair,priya@example.test,chat_query,"'=HYPERLINK(""http://example.test""), leak test",`,
    );
    expect(db.audits).toEqual([
      {
        userId: 'admin-1',
        action: 'audit_trail_export',
        summary: 'Exported 1 of 1 audit trail entries as CSV',
      },
    ]);
  });
});
