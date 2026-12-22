/**
 * Minimal stand-ins for the Supabase clients used by the API routes.
 * Each test sets the signed-in user and the rows a table query returns.
 */
import { vi } from 'vitest';

export interface MockState {
  user: { id: string } | null;
  /** Row returned by `.single()` for each table. */
  rows: Record<string, Record<string, unknown> | null>;
  inserts: Array<{ table: string; values: unknown }>;
  /** Every equality filter applied, so tests can check which rows a route asked for. */
  filters: Array<{ table: string; column: string; value: unknown }>;
}

export const state: MockState = { user: null, rows: {}, inserts: [], filters: [] };

export function resetState(): void {
  state.user = null;
  state.rows = {};
  state.inserts = [];
  state.filters = [];
}

function query(table: string) {
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      state.filters.push({ table, column, value });
      return builder;
    },
    single: async () => {
      const row = state.rows[table] ?? null;
      return { data: row, error: row ? null : { message: 'not found' } };
    },
    insert: (values: unknown) => {
      state.inserts.push({ table, values });
      const done = Promise.resolve({ data: null, error: null });
      // Awaited directly, or chained with .select().single() to read the inserted row.
      return {
        then: done.then.bind(done),
        select: () => ({ single: async () => ({ data: state.rows[table] ?? { id: `${table}-1` }, error: null }) }),
      };
    },
  };
  return builder;
}

export const serverClientModule = {
  getSupabaseServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: (table: string) => query(table),
  }),
};

export const adminClientModule = {
  getSupabaseServerAdminClient: () => ({ from: (table: string) => query(table) }),
};

export const loggerModule = {
  getLogger: async () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }),
};
