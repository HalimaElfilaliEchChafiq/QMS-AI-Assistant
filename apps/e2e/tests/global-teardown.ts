import { createClient } from '@supabase/supabase-js';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { E2E_PREFIX, USERS } from './fixtures';

/** Only a local stack may be cleaned with the service-role key. */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * Local Supabase connection: the environment, else apps/web/.env.local. In
 * the file the last occurrence of a name wins, as with dotenv overrides.
 */
function connection() {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    const file = path.join(__dirname, '..', '..', 'web', '.env.local');
    const fromFile: Record<string, string> = {};
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
      if (match) fromFile[match[1]!] = match[2]!.trim();
    }
    url ||= fromFile.NEXT_PUBLIC_SUPABASE_URL;
    key ||= fromFile.SUPABASE_SERVICE_ROLE_KEY;
  }
  if (!url || !key)
    throw new Error(
      'No Supabase URL or service-role key for the e2e teardown.',
    );
  if (!LOCAL_HOSTS.has(new URL(url).hostname))
    throw new Error(
      `The e2e teardown deletes records and runs only against a local Supabase stack, not ${new URL(url).host}.`,
    );
  return { url, key };
}

function check(step: string, error: { message: string } | null) {
  if (error) throw new Error(`e2e teardown, ${step}: ${error.message}`);
}

/**
 * Remove what the suite created, so the demo data stays as seeded: documents
 * whose title starts with the E2E prefix and their stored files, PFMEA
 * reports whose process starts with it, and the demo users' chat sessions in
 * which they asked an "E2E check:" question. Audit-trail rows are kept: the
 * trail is kept as written.
 */
export default async function globalTeardown() {
  // E2E_KEEP_RECORDS=1 leaves them in place to inspect a failure.
  if (process.env.E2E_KEEP_RECORDS === '1') return;
  const { url, key } = connection();
  const db = createClient(url, key, { auth: { persistSession: false } });
  const like = `${E2E_PREFIX} %`;

  const documents = await db
    .from('documents')
    .select('id, file_path')
    .like('title', like);
  check('listing documents', documents.error);
  const paths = (documents.data ?? [])
    .map((d) => d.file_path as string | null)
    .filter((p): p is string => Boolean(p));
  if (paths.length > 0)
    check(
      'removing stored files',
      (await db.storage.from('qms_documents').remove(paths)).error,
    );
  if (documents.data?.length)
    check(
      'deleting documents',
      (
        await db
          .from('documents')
          .delete()
          .in(
            'id',
            documents.data.map((d) => d.id),
          )
      ).error,
    );

  check(
    'deleting PFMEA reports',
    (await db.from('pfmea_reports').delete().like('process', like)).error,
  );

  const accounts = await db
    .from('accounts')
    .select('id')
    .in('email', Object.values(USERS));
  check('listing demo users', accounts.error);
  const demoUsers = (accounts.data ?? []).map((a) => a.id as string);
  if (demoUsers.length === 0) return;
  const sessions = await db
    .from('chat_sessions')
    .select('id, chat_messages!inner(role, content)')
    .in('user_id', demoUsers)
    .eq('chat_messages.role', 'user')
    .like('chat_messages.content', `${E2E_PREFIX} check:%`);
  check('listing chat sessions', sessions.error);
  const ids = [...new Set((sessions.data ?? []).map((s) => s.id as string))];
  if (ids.length > 0)
    check(
      'deleting chat sessions',
      (await db.from('chat_sessions').delete().in('id', ids)).error,
    );
}
