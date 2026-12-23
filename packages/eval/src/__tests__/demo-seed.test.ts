import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_PATH_PREFIX,
  DEMO_USERS,
  assertLocal,
  demoFilePath,
  removeDemo,
} from '../demo-seed';

const conn = (url: string) => ({ url, anonKey: 'a', serviceKey: 's' });

describe('demo seed', () => {
  it('refuses any database that is not on this machine', () => {
    expect(() => assertLocal(conn('http://127.0.0.1:54321'))).not.toThrow();
    expect(() => assertLocal(conn('http://localhost:54321'))).not.toThrow();
    expect(() => assertLocal(conn('https://abcd.supabase.co'))).toThrow(
      /Refusing to seed abcd.supabase.co/,
    );
    expect(() => assertLocal(conn('http://127.0.0.1.example.com'))).toThrow(
      /Refusing/,
    );
  });

  it('covers every clearance level with exactly one administrator, all on a reserved example domain', () => {
    expect(new Set(DEMO_USERS.map((u) => u.clearance))).toEqual(
      new Set(['high', 'low', 'medium']),
    );
    expect(new Set(DEMO_USERS.map((u) => u.email)).size).toBe(
      DEMO_USERS.length,
    );
    expect(DEMO_USERS.filter((u) => u.role === 'admin')).toHaveLength(1);
    expect(
      DEMO_USERS.every((u) => u.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`)),
    ).toBe(true);
    expect(DEMO_EMAIL_DOMAIN.endsWith('.example')).toBe(true);
  });

  it('stores every corpus document under the demo prefix with a distinct path', () => {
    const paths = loadCorpus().map(demoFilePath);
    expect(paths.every((p) => p.startsWith(DEMO_PATH_PREFIX))).toBe(true);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('removeDemo', () => {
  it('removes every demo user even when there are several pages', async () => {
    // 450 users: deleting while paging would shift page 2 and skip users.
    let users = Array.from({ length: 450 }, (_, i) => ({
      id: `u-${i}`,
      email:
        i % 3 === 0
          ? `other${i}@plant.example`
          : `demo${i}@${DEMO_EMAIL_DOMAIN}`,
    }));
    const expected = users.filter((u) => u.email.endsWith(DEMO_EMAIL_DOMAIN));
    const deleted: string[] = [];
    const cleared: string[] = [];
    let table = '';
    const query = {
      select: () => query,
      like: async () => ({ data: [], error: null }),
      delete: () => query,
      eq: async () => ({ error: null }),
      not: async () => {
        cleared.push(table);
        return { error: null };
      },
    };
    const admin = {
      from: (name: string) => {
        table = name;
        return query;
      },
      storage: { from: () => ({ remove: async () => ({ error: null }) }) },
      auth: {
        admin: {
          listUsers: async ({
            page,
            perPage,
          }: {
            page: number;
            perPage: number;
          }) => ({
            data: { users: users.slice((page - 1) * perPage, page * perPage) },
            error: null,
          }),
          deleteUser: async (id: string) => {
            deleted.push(id);
            users = users.filter((u) => u.id !== id);
            return { error: null };
          },
        },
      },
    };
    const lines: string[] = [];
    await removeDemo(admin as never, (m) => lines.push(m));
    expect(deleted.sort()).toEqual(expected.map((u) => u.id).sort());
    expect(cleared).toEqual(['continuous_improvement_insights']);
    expect(lines[0]).toBe(
      `Removed 0 demo documents and ${expected.length} demo users.`,
    );
  });
});
