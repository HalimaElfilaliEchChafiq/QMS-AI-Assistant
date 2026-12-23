/**
 * /api/qms/insights: admin only, grounded in stored records, and never reflects
 * database errors to the client.
 */
import { NextRequest } from 'next/server';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loggerModule } from './supabase-mock';

const db = vi.hoisted(() => ({
  lists: {} as Record<string, unknown[]>,
  inserted: [] as Array<{ table: string; values: unknown }>,
  deleted: null as Record<string, unknown> | null,
  deleteFilters: [] as unknown[],
  admin: true as boolean | 'anonymous',
  llmAnswers: [] as string[],
}));

vi.mock('@kit/shared/logger', () => loggerModule);
vi.mock('~/lib/server/verify-admin-api', async () => {
  class AdminAuthError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  }
  return {
    AdminAuthError,
    verifyAdminForApi: async () => {
      if (db.admin === 'anonymous')
        throw new AdminAuthError('Unauthorized', 401);
      if (!db.admin) throw new AdminAuthError('Admin access required', 403);
      return { id: 'admin-1' };
    },
  };
});
vi.mock('@kit/llm/client', () => ({
  createLLMProvider: async () => ({
    name: 'ollama',
    model: 'fake',
    chat: async () => {
      const content = db.llmAnswers.shift();
      if (content === undefined) throw new Error('unexpected model call');
      return {
        content,
        model: 'fake',
        provider: 'ollama',
        inputTokens: null,
        outputTokens: null,
        latencyMs: 1,
      };
    },
    chatStream: () => {
      throw new Error('not used');
    },
  }),
}));
// open_quality_actions() applies the caller's clearance, so it is called in the
// admin's own session; the service-role client has no rpc here on purpose.
vi.mock('@kit/supabase/server-client', () => ({
  getSupabaseServerClient: () => ({
    rpc: (fn: string) => ({
      limit: async () => ({
        data:
          fn === 'open_quality_actions' ? (db.lists.quality_actions ?? []) : [],
        error: null,
      }),
    }),
  }),
}));
vi.mock('@kit/supabase/server-admin-client', () => ({
  getSupabaseServerAdminClient: () => ({
    from: (table: string) => {
      const list = { data: db.lists[table] ?? [], error: null };
      const reader = {
        neq: () => reader,
        order: () => reader,
        limit: async () => list,
        then: (r: (v: unknown) => void) => r(list),
      };
      return {
        select: () => reader,
        insert: (values: unknown) => {
          db.inserted.push({ table, values });
          const rows = Array.isArray(values)
            ? values.map((v, i) => ({
                id: `row-${i}`,
                created_at: '2026-12-22T10:00:00Z',
                ...v,
              }))
            : [];
          return {
            select: async () => ({ data: rows, error: null }),
            then: (r: (v: unknown) => void) => r({ data: null, error: null }),
          };
        },
        delete: () => ({
          eq: (_column: string, value: unknown) => {
            db.deleteFilters.push(value);
            return {
              select: () => ({
                maybeSingle: async () => ({ data: db.deleted, error: null }),
              }),
            };
          },
        }),
      };
    },
  }),
}));

const route = await import('../../app/api/qms/insights/route');

const ID = '5a1d0c4e-2b7f-4c1a-9d3e-6f8a7b9c0d1e';
const action = (title: string) => ({
  title,
  process: 'Machining',
  source: 'audit',
  source_ref: null,
  action_priority: null,
  due_date: '2027-01-15',
});

beforeEach(() => {
  db.lists = {};
  db.inserted = [];
  db.deleted = null;
  db.deleteFilters = [];
  db.admin = true;
  db.llmAnswers = [];
});

describe('POST /api/qms/insights', () => {
  it('refuses anonymous callers and non-admins', async () => {
    db.admin = 'anonymous';
    expect((await route.POST()).status).toBe(401);
    db.admin = false;
    expect((await route.POST()).status).toBe(403);
  });

  it('does not call the model when fewer than two records exist', async () => {
    db.lists = { quality_actions: [action('Only one')] };
    const res = await route.POST();
    expect(res.status).toBe(422);
    expect(db.inserted).toEqual([]);
  });

  it('saves only grounded themes with record labels and records the run in the audit trail', async () => {
    db.lists = {
      eight_d_reports: [
        {
          reference: '8D-2026-019',
          title: 'Bore oversize',
          part: 'HSG-100',
          report: {},
        },
      ],
      quality_actions: [
        action('Add second bore-gauge check'),
        action('Replace worn tool'),
      ],
    };
    db.llmAnswers = [
      JSON.stringify({
        insights: [
          {
            theme: 'Bore size escapes after tool change',
            finding: 'Bore size escapes after tool changes',
            evidence: ['E1', 'E2'],
            recommendation:
              'Add a first-off check to the tool-change procedure',
          },
          {
            theme: 'Invented',
            finding: 'Invented',
            evidence: ['E1', 'E9'],
            recommendation: 'r',
          },
        ],
      }),
      JSON.stringify({
        insights: [
          {
            theme: 'Bore size escapes after tool change',
            finding: 'Bore size escapes after tool changes',
            evidence: ['E1', 'E2'],
            recommendation:
              'Add a first-off check to the tool-change procedure',
          },
        ],
      }),
      // The verification pass confirms both records of the kept theme.
      JSON.stringify({ supporting: ['E1', 'E2'] }),
    ];
    const res = await route.POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      scope: Record<string, number>;
      insights: unknown[];
      dropped: number;
    };
    expect(body.scope).toEqual({ eightD: 1, actions: 2, pfmeaRows: 0 });
    expect(body.dropped).toBe(0);

    const saved = db.inserted.find(
      (i) => i.table === 'continuous_improvement_insights',
    )!.values as Array<Record<string, unknown>>;
    expect(saved).toEqual([
      {
        theme: 'Bore size escapes after tool change',
        recurring_finding: 'Bore size escapes after tool changes',
        recommendation: 'Add a first-off check to the tool-change procedure',
        linked_documents: [
          '8D-2026-019',
          'Action: Add second bore-gauge check',
        ],
      },
    ]);
    const audit = db.inserted.find((i) => i.table === 'audit_trail')!
      .values as Record<string, unknown>;
    expect(audit).toMatchObject({
      user_id: 'admin-1',
      action: 'insights_generation',
    });
  });
});

describe('DELETE /api/qms/insights', () => {
  const del = (id: string) =>
    route.DELETE(
      new NextRequest(`http://localhost/api/qms/insights?id=${id}`, {
        method: 'DELETE',
      }),
    );

  it('rejects an id that is not a UUID before touching the database', async () => {
    expect((await del('1 or 1=1')).status).toBe(400);
    expect(db.deleteFilters).toEqual([]);
  });

  it('returns 404 for an unknown insight and records a deletion in the audit trail', async () => {
    expect((await del(ID)).status).toBe(404);
    db.deleted = { recurring_finding: 'Bore size escapes' };
    expect((await del(ID)).status).toBe(200);
    expect(
      db.inserted.find((i) => i.table === 'audit_trail')!.values,
    ).toMatchObject({
      action: 'insight_deleted',
      query: 'Deleted insight: Bore size escapes',
    });
  });
});
