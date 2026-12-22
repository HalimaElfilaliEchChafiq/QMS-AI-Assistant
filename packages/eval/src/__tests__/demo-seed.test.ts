import { describe, expect, it } from 'vitest';

import { loadCorpus } from '../corpus';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_PATH_PREFIX,
  DEMO_USERS,
  assertLocal,
  demoFilePath,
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
