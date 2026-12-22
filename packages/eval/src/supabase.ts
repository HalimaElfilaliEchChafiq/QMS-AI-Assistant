/**
 * Connections to the two local Supabase stacks:
 * - the app stack (supabase/ at the repository root), which the web app and
 *   the demo seed use;
 * - the eval stack (generated in .eval-stack/ by `pnpm eval:db start`), the
 *   only one the evaluation CLIs connect to, so an evaluation never needs the
 *   demo removed and can never write to the demo database.
 */
import { type SupabaseClient, createClient } from '@supabase/supabase-js';

import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Criticality } from './corpus';
import { EVAL_WORKDIR_NAME, isAppStackUrl, isEvalStackUrl } from './eval-stack';

export interface Connection {
  url: string;
  anonKey: string;
  serviceKey: string;
}

export const REPO_ROOT = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../..',
);

const SHELL_SAFE = /^[\w./:\\-]+$/;

/**
 * One shell command line for the local Supabase CLI. npx is a .cmd file on
 * Windows, so it needs a shell. Every part is a fixed string or a path; plain
 * parts stay bare (cmd.exe strips the outer quotes of a line that starts with
 * a quote) and any other part is double-quoted, which cmd.exe and sh accept.
 */
export function supabaseCommand(
  workdir: string | null,
  args: string[],
): string {
  return [
    'npx',
    'supabase',
    ...(workdir ? ['--workdir', workdir] : []),
    ...args,
  ]
    .map((part) => {
      if (SHELL_SAFE.test(part)) return part;
      if (part.includes('"'))
        throw new Error(
          `Cannot pass ${part} to the shell: it contains a double quote.`,
        );
      return `"${part}"`;
    })
    .join(' ');
}

/** Runs `supabase status -o env` for a project folder and returns its output, or null when the stack is down. */
export type StatusRunner = (workdir: string | null) => string | null;

const runStatus: StatusRunner = (workdir) => {
  try {
    return execSync(supabaseCommand(workdir, ['status', '-o', 'env']), {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
};

export function parseStatusEnv(out: string): Connection | null {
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
}

function fromEnv(
  env: NodeJS.ProcessEnv,
  prefix: '' | 'EVAL_',
): Connection | null {
  const url = env[`${prefix}SUPABASE_URL`];
  const anonKey = env[`${prefix}SUPABASE_ANON_KEY`];
  const serviceKey = env[`${prefix}SUPABASE_SERVICE_ROLE_KEY`];
  return url && anonKey && serviceKey ? { url, anonKey, serviceKey } : null;
}

/**
 * The evaluation database: EVAL_SUPABASE_URL / EVAL_SUPABASE_ANON_KEY /
 * EVAL_SUPABASE_SERVICE_ROLE_KEY when set (CI points them at its one fresh
 * stack), otherwise the local eval stack. SUPABASE_URL is ignored on purpose:
 * a shell set up for the app cannot send an evaluation to the demo database.
 */
export function findEvalConnection(
  env: NodeJS.ProcessEnv = process.env,
  status: StatusRunner = runStatus,
): Connection {
  const explicit = fromEnv(env, 'EVAL_');
  if (explicit) {
    // Trusted as given (CI has one stack), but a local shell pointed at the demo database is worth a warning.
    if (!env.CI && isAppStackUrl(explicit.url))
      process.stderr.write(
        `Warning: EVAL_SUPABASE_URL (${explicit.url}) is the app's demo database; evaluations will write test users there.\n`,
      );
    return explicit;
  }
  const out = status(EVAL_WORKDIR_NAME);
  const conn = out ? parseStatusEnv(out) : null;
  if (!conn)
    throw new Error(
      'The evaluation database is not running. Start it with `pnpm eval:db start` (a second local Supabase stack, separate from the demo).',
    );
  if (isAppStackUrl(conn.url))
    throw new Error(
      `Refusing to evaluate on ${conn.url}: that is the app and demo stack, not the eval stack.`,
    );
  return conn;
}

/** The app and demo database: SUPABASE_URL and keys when set, otherwise the root project. Never the eval stack. */
export function findAppConnection(
  env: NodeJS.ProcessEnv = process.env,
  status: StatusRunner = runStatus,
): Connection {
  const conn =
    fromEnv(env, '') ??
    (() => {
      const out = status(null);
      return out ? parseStatusEnv(out) : null;
    })();
  if (!conn)
    throw new Error(
      'Local Supabase is not running. Start it with `npx supabase start`, or set SUPABASE_URL and the keys.',
    );
  if (isEvalStackUrl(conn.url))
    throw new Error(
      `Refusing to use ${conn.url}: that is the evaluation stack, which holds no demo data.`,
    );
  return conn;
}

const CLIENT_OPTIONS = {
  auth: { persistSession: false, autoRefreshToken: false },
};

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
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user)
    throw new Error(`Could not create ${email}: ${error?.message}`);
  const { error: accessError } = await admin
    .from('accounts')
    .update({ role: 'user', criticality_level: clearance })
    .eq('id', data.user.id);
  if (accessError)
    throw new Error(
      `Could not set clearance for ${email}: ${accessError.message}`,
    );
  const client = createClient(conn.url, conn.anonKey, CLIENT_OPTIONS);
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError)
    throw new Error(`Could not sign in ${email}: ${signInError.message}`);
  return { id: data.user.id, client };
}

/** Refuses to run on a database that holds documents the evaluation did not create. */
export async function assertEmptyDocuments(
  admin: SupabaseClient,
): Promise<void> {
  const { count, error } = await admin
    .from('documents')
    .select('id', { count: 'exact', head: true });
  if (error)
    throw new Error(`Could not inspect the database: ${error.message}`);
  if ((count ?? 0) > 0) {
    throw new Error(
      `Refusing to run: the database already holds ${count} document(s). Run evaluations on the eval stack (pnpm eval:db start; pnpm eval:db reset empties it).`,
    );
  }
}
