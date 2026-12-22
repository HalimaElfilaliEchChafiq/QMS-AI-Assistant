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
  /** Every insert and update, with the client that made it (user = RLS, admin = service role). */
  writes: Array<{
    client: Client;
    op: 'insert' | 'update';
    table: string;
    values: unknown;
  }>;
  /** Rows an `.update().eq().select()` reports as changed; 0 simulates a conditional update that matched nothing. */
  updatedRows: number;
}

type Client = 'user' | 'admin';

/** The updated_at the mock's touch trigger gives an updated row. */
export const UPDATED_AT = '2026-12-22T00:00:00Z';

export const state: MockState = {
  user: null,
  rows: {},
  inserts: [],
  filters: [],
  writes: [],
  updatedRows: 1,
};

export function resetState(): void {
  state.user = null;
  state.rows = {};
  state.inserts = [];
  state.filters = [];
  state.writes = [];
  state.updatedRows = 1;
}

function query(table: string, client: Client) {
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
    maybeSingle: async () => ({ data: state.rows[table] ?? null, error: null }),
    insert: (values: unknown) => {
      state.inserts.push({ table, values });
      state.writes.push({ client, op: 'insert', table, values });
      const done = Promise.resolve({ data: null, error: null });
      // Awaited directly, or chained with .select().single() to read the inserted row.
      return {
        then: done.then.bind(done),
        select: () => ({
          single: async () => ({
            data: state.rows[table] ?? { id: `${table}-1` },
            error: null,
          }),
        }),
      };
    },
    update: (values: unknown) => {
      state.writes.push({ client, op: 'update', table, values });
      const done = Promise.resolve({ data: null, error: null });
      const chain = {
        then: done.then.bind(done),
        eq: (column: string, value: unknown) => {
          state.filters.push({ table, column, value });
          return chain;
        },
        // `.update().eq().select()` returns the updated rows; `.single()` the one row, with the new values.
        select: () => {
          const rows = Array.from({ length: state.updatedRows }, () => ({
            id: 'updated',
            updated_at: UPDATED_AT,
          }));
          const done = Promise.resolve({ data: rows, error: null });
          return {
            then: done.then.bind(done),
            single: async () => ({
              data: {
                ...(state.rows[table] ?? {}),
                ...(values as object),
                updated_at: UPDATED_AT,
              },
              error: null,
            }),
            // Null when the conditional update matched no row (updatedRows = 0).
            maybeSingle: async () => ({
              data:
                state.updatedRows === 0
                  ? null
                  : {
                      ...(state.rows[table] ?? {}),
                      ...(values as object),
                      updated_at: UPDATED_AT,
                    },
              error: null,
            }),
          };
        },
      };
      return chain;
    },
  };
  return builder;
}

export const serverClientModule = {
  getSupabaseServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    from: (table: string) => query(table, 'user'),
  }),
};

export const adminClientModule = {
  getSupabaseServerAdminClient: () => ({
    from: (table: string) => query(table, 'admin'),
  }),
};

export const loggerModule = {
  getLogger: async () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }),
};
