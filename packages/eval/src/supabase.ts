/**
 * Connection to the local Supabase stack for evaluation runs: from
 * SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY, otherwise
 * from `supabase status -o env` at the repository root.
 */
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type SupabaseClient, createClient } from '@supabase/supabase-js';

import { type Criticality } from './corpus';

export interface Connection {
  url: string;
  anonKey: string;
  serviceKey: string;
}

export const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

export function findConnection(env: NodeJS.ProcessEnv = process.env): Connection {
  if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY) {
    return { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY };
  }
  let out = '';
  try {
    out = execSync('npx supabase status -o env', { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    throw new Error('Local Supabase is not running. Start it with `npx supabase start`, or set SUPABASE_URL and the keys.');
  }
  const values = Object.fromEntries(
    out
      .split(/\r?\n/)
      .map((line) => /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim()))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [m[1], m[2]]),
  );
  if (!values.API_URL || !values.ANON_KEY || !values.SERVICE_ROLE_KEY) throw new Error('`supabase status` did not report the API URL and keys.');
  return { url: values.API_URL, anonKey: values.ANON_KEY, serviceKey: values.SERVICE_ROLE_KEY };
}

const CLIENT_OPTIONS = { auth: { persistSession: false, autoRefreshToken: false } };

export function serviceClient(conn: Connection): SupabaseClient {
  return createClient(conn.url, conn.serviceKey, CLIENT_OPTIONS);
}

/** Creates a confirmed user with the given clearance and returns a client signed in as that user. */
export async function createEvalUser(
  conn: Connection,
  admin: SupabaseClient,
  email: string,
  clearance: Criticality,
): Promise<{ id: string; client: SupabaseClient }> {
  const password = `eval-${crypto.randomUUID()}-A1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Could not create ${email}: ${error?.message}`);
  const { error: accessError } = await admin.from('accounts').update({ role: 'user', criticality_level: clearance }).eq('id', data.user.id);
  if (accessError) throw new Error(`Could not set clearance for ${email}: ${accessError.message}`);
  const client = createClient(conn.url, conn.anonKey, CLIENT_OPTIONS);
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw new Error(`Could not sign in ${email}: ${signInError.message}`);
  return { id: data.user.id, client };
}

/** Refuses to run on a database that holds documents the evaluation did not create. */
export async function assertEmptyDocuments(admin: SupabaseClient): Promise<void> {
  const { count, error } = await admin.from('documents').select('id', { count: 'exact', head: true });
  if (error) throw new Error(`Could not inspect the database: ${error.message}`);
  if ((count ?? 0) > 0) {
    throw new Error(`Refusing to run: the database already holds ${count} document(s). Run the evaluation on an empty local database (npx supabase db reset).`);
  }
}
