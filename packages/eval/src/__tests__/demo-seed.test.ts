import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_PATH_PREFIX,
  DEMO_USERS,
  assertLocal,
  citesDemoRecord,
  demoDocumentCount,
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
    // One insight cites a demo 8D, the other only records the demo never made.
    const insights = [
      { id: 'i-demo', linked_documents: ['8D-2026-017'] },
      {
        id: 'i-other',
        linked_documents: [{ label: 'PFMEA Press line, OP 5: Short stroke' }],
      },
    ];
    const query = {
      select: () =>
        table === 'continuous_improvement_insights'
          ? Promise.resolve({ data: insights, error: null })
          : query,
      like: async () => ({ data: [], error: null }),
      delete: () => query,
      eq: async () => ({ error: null }),
      in: async (_column: string, ids: string[]) => {
        cleared.push(...ids);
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
    expect(cleared).toEqual(['i-demo']);
    expect(lines[0]).toBe(
      `Removed 0 demo documents and ${expected.length} demo users.`,
    );
  });
});

describe('citesDemoRecord', () => {
  it('recognises demo 8D references, PFMEA processes and action titles, as text or labelled objects', () => {
    expect(citesDemoRecord(['8D-2026-017'])).toBe(true);
    expect(
      citesDemoRecord([
        { label: 'PFMEA HSG-100 housing line, OP 40: O-ring cut' },
      ]),
    ).toBe(true);
    expect(
      citesDemoRecord([
        'Action: Add a second bore-gauge check after tool change on OP 20',
      ]),
    ).toBe(true);
  });

  it('keeps insights drafted from other records', () => {
    expect(
      citesDemoRecord(['8D-2027-001', { label: 'PFMEA Press line' }]),
    ).toBe(false);
    expect(citesDemoRecord(null)).toBe(false);
    expect(citesDemoRecord([])).toBe(false);
  });
});

describe('demoDocumentCount', () => {
  const client = (result: { count: number | null; error: unknown }) => {
    const calls: unknown[][] = [];
    const query = {
      select: (...args: unknown[]) => {
        calls.push(['select', ...args]);
        return query;
      },
      like: async (...args: unknown[]) => {
        calls.push(['like', ...args]);
        return result;
      },
    };
    return { admin: { from: () => query }, calls };
  };

  it('counts only documents under the demo path', async () => {
    const { admin, calls } = client({ count: 22, error: null });
    expect(await demoDocumentCount(admin as never)).toBe(22);
    expect(calls[1]?.[1]).toBe('file_path');
    expect(String(calls[1]?.[2])).toMatch(/%$/);
  });

  it('reads a missing count as 0 and reports errors', async () => {
    expect(
      await demoDocumentCount(
        client({ count: null, error: null }).admin as never,
      ),
    ).toBe(0);
    await expect(
      demoDocumentCount(
        client({ count: null, error: { message: 'denied' } }).admin as never,
      ),
    ).rejects.toThrow('Could not count demo documents: denied');
  });
});
