/**
 * Connection details for the local Supabase stack used by integration tests.
 * Read from SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY when
 * set (CI), otherwise from `supabase status -o env`.
 */
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

import { type SupabaseClient, createClient } from '@supabase/supabase-js';

export interface LocalSupabase {
  url: string;
  anonKey: string;
  serviceKey: string;
}

const REPO_ROOT = resolve(__dirname, '../../../../..');

export function localSupabase(): LocalSupabase | null {
  const env = process.env;
  if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY) {
    return { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY };
  }
  try {
    const out = execSync('npx supabase status -o env', { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const values = Object.fromEntries(
      out
        .split(/\r?\n/)
        .map((line) => /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim()))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => [m[1], m[2]]),
    );
    if (!values.API_URL || !values.ANON_KEY || !values.SERVICE_ROLE_KEY) return null;
    return { url: values.API_URL, anonKey: values.ANON_KEY, serviceKey: values.SERVICE_ROLE_KEY };
  } catch {
    return null;
  }
}

export function serviceClient(conn: LocalSupabase): SupabaseClient {
  return createClient(conn.url, conn.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Creates a confirmed user with the given access and returns a client signed in as that user. */
export async function createUserClient(
  conn: LocalSupabase,
  admin: SupabaseClient,
  email: string,
  access: { role: 'admin' | 'user'; criticality: 'low' | 'medium' | 'high' },
): Promise<{ id: string; client: SupabaseClient }> {
  const password = `pw-${Math.random().toString(36).slice(2)}-A1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  const { error: accessError } = await admin
    .from('accounts')
    .update({ role: access.role, criticality_level: access.criticality })
    .eq('id', data.user.id);
  if (accessError) throw new Error(`setting access failed: ${accessError.message}`);

  const client = createClient(conn.url, conn.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw new Error(`sign-in failed: ${signInError.message}`);
  return { id: data.user.id, client };
}
