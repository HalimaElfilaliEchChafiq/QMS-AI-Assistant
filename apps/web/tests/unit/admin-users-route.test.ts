/**
 * GET /api/admin/users: admins only; last activity is the later of the last
 * sign-in and the latest audited action, read in one grouped query.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loggerModule } from './supabase-mock';

const db = vi.hoisted(() => ({
  user: { id: 'admin-1' } as { id: string } | null,
  role: 'admin',
  rpcCalls: [] as string[],
}));

vi.mock('@kit/shared/logger', () => loggerModule);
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
    from: () => ({
      select: () => ({
        order: async () => ({
          data: [
            { id: 'u-1', name: 'Priya Nair', role: 'user' },
            { id: 'u-2', name: 'Tomas Reyes', role: 'user' },
            { id: 'u-3', name: 'Ana Silva', role: 'user' },
          ],
          error: null,
        }),
      }),
    }),
    auth: {
      admin: {
        listUsers: async () => ({
          data: {
            users: [
              { id: 'u-1', last_sign_in_at: '2026-12-01T08:00:00Z' },
              { id: 'u-2', last_sign_in_at: '2026-12-20T08:00:00Z' },
              { id: 'u-3', last_sign_in_at: null },
            ],
          },
          error: null,
        }),
      },
    },
    rpc: async (name: string) => {
      db.rpcCalls.push(name);
      return {
        data: [
          { user_id: 'u-1', last_at: '2026-12-18T10:00:00Z' },
          { user_id: 'u-2', last_at: '2026-12-02T10:00:00Z' },
        ],
        error: null,
      };
    },
  }),
}));

const { GET } = await import('../../app/api/admin/users/route');

beforeEach(() => {
  db.user = { id: 'admin-1' };
  db.role = 'admin';
  db.rpcCalls = [];
});

describe('GET /api/admin/users', () => {
  it('refuses anonymous callers and non-admins', async () => {
    db.role = 'user';
    expect((await GET()).status).toBe(403);
    db.user = null;
    expect((await GET()).status).toBe(401);
    expect(db.rpcCalls).toEqual([]);
  });

  it('reads last activity in one query and keeps the later of sign-in and action', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(db.rpcCalls).toEqual(['last_audit_activity']);
    const body = (await res.json()) as {
      users: Array<{ id: string; last_active_at: string | null }>;
      currentUserId: string;
    };
    expect(
      Object.fromEntries(body.users.map((u) => [u.id, u.last_active_at])),
    ).toEqual({
      'u-1': '2026-12-18T10:00:00Z',
      'u-2': '2026-12-20T08:00:00Z',
      'u-3': null,
    });
    expect(body.currentUserId).toBe('admin-1');
  });
});
