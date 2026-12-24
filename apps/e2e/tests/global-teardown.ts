import { createClient } from '@supabase/supabase-js';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { E2E_PREFIX } from './fixtures';

/** Local Supabase connection: the environment, else apps/web/.env.local. */
function connection() {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    const file = path.join(__dirname, '..', '..', 'web', '.env.local');
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const [name, ...rest] = line.split('=');
      const value = rest.join('=').trim();
      if (name === 'NEXT_PUBLIC_SUPABASE_URL') url ??= value;
      if (name === 'SUPABASE_SERVICE_ROLE_KEY') key ??= value;
    }
  }
  if (!url || !key)
    throw new Error(
      'No Supabase URL or service-role key for the e2e teardown.',
    );
  return { url, key };
}

/**
 * Remove what the suite created (records whose title, process or first
 * question starts with the E2E prefix), so the demo data stays as seeded.
 */
export default async function globalTeardown() {
  // E2E_KEEP_RECORDS=1 leaves them in place to inspect a failure.
  if (process.env.E2E_KEEP_RECORDS === '1') return;
  const { url, key } = connection();
  const db = createClient(url, key, { auth: { persistSession: false } });
  const like = `${E2E_PREFIX} %`;

  const { data: documents, error } = await db
    .from('documents')
    .select('id, file_path')
    .like('title', like);
  if (error) throw error;
  const paths = (documents ?? []).map((d) => d.file_path).filter(Boolean);
  if (paths.length > 0) await db.storage.from('qms_documents').remove(paths);
  if (documents?.length)
    await db
      .from('documents')
      .delete()
      .in(
        'id',
        documents.map((d) => d.id),
      );

  await db.from('pfmea_reports').delete().like('process', like);

  const { data: messages } = await db
    .from('chat_messages')
    .select('session_id')
    .like('content', `%${E2E_PREFIX} check:%`);
  const sessions = [...new Set((messages ?? []).map((m) => m.session_id))];
  if (sessions.length > 0)
    await db.from('chat_sessions').delete().in('id', sessions);
}
