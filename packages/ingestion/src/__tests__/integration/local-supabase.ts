/**
 * Connection details for the local Supabase stack used by integration tests.
 * Read from SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY when
 * set (CI), otherwise from `supabase status -o env`.
 */
import { type SupabaseClient, createClient } from '@supabase/supabase-js';

import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

export interface LocalSupabase {
  url: string;
  anonKey: string;
  serviceKey: string;
}

const REPO_ROOT = resolve(__dirname, '../../../../..');

export function localSupabase(): LocalSupabase | null {
  const conn = findLocalSupabase();
  // In CI a missing database is an error, never a silent skip.
  if (!conn && process.env.CI)
    throw new Error(
      'Integration tests need SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in CI',
    );
  return conn;
}

function findLocalSupabase(): LocalSupabase | null {
  const env = process.env;
  if (
    env.SUPABASE_URL &&
    env.SUPABASE_ANON_KEY &&
    env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return {
      url: env.SUPABASE_URL,
      anonKey: env.SUPABASE_ANON_KEY,
      serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    };
  }
  try {
    const out = execSync('npx supabase status -o env', {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const values = Object.fromEntries(
      out
        .split(/\r?\n/)
        .map((line) => /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim()))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => [m[1], m[2]]),
    );
    if (!values.API_URL || !values.ANON_KEY || !values.SERVICE_ROLE_KEY)
      return null;
    return {
      url: values.API_URL,
      anonKey: values.ANON_KEY,
      serviceKey: values.SERVICE_ROLE_KEY,
    };
  } catch {
    return null;
  }
}

export function serviceClient(conn: LocalSupabase): SupabaseClient {
  return createClient(conn.url, conn.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Creates a confirmed user with the given access and returns a client signed in as that user. */
export async function createUserClient(
  conn: LocalSupabase,
  admin: SupabaseClient,
  email: string,
  access: { role: 'admin' | 'user'; criticality: 'low' | 'medium' | 'high' },
): Promise<{ id: string; client: SupabaseClient }> {
  const password = `pw-${Math.random().toString(36).slice(2)}-A1!`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user)
    throw new Error(`createUser failed: ${error?.message}`);
  const { error: accessError } = await admin
    .from('accounts')
    .update({ role: access.role, criticality_level: access.criticality })
    .eq('id', data.user.id);
  if (accessError)
    throw new Error(`setting access failed: ${accessError.message}`);

  const client = createClient(conn.url, conn.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw new Error(`sign-in failed: ${signInError.message}`);
  return { id: data.user.id, client };
}

/**
 * The re-index test re-embeds every chunk in the database. Refuse to run
 * against a database that holds documents these tests did not create, so a
 * developer's real vectors are never overwritten (`supabase db reset` first).
 */
export async function assertDisposableDatabase(
  admin: SupabaseClient,
): Promise<void> {
  const { count, error } = await admin
    .from('documents')
    .select('id', { count: 'exact', head: true });
  if (error)
    throw new Error(`Could not inspect the database: ${error.message}`);
  if ((count ?? 0) > 0) {
    throw new Error(
      `Refusing to run: the database already holds ${count} document(s). Integration tests re-embed every chunk; run them on an empty local database (npx supabase db reset).`,
    );
  }
}
