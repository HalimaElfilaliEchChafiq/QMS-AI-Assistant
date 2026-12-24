/**
 * Demo seed for a LOCAL database (fictional supplier Atlas Components): demo
 * users per role and clearance, and the demo corpus stored in the documents
 * bucket and ingested through the production pipeline. CLI: cli/seed-demo.ts.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { ingestDocumentText } from '@kit/ingestion/pipeline';

import { type CorpusDocument, type Criticality } from './corpus';
import { DEMO_ACTIONS, DEMO_EIGHT_DS, DEMO_PFMEAS } from './demo-workspace';
import { type Connection } from './supabase';

export const DEMO_PATH_PREFIX = 'demo/';
export const DEMO_EMAIL_DOMAIN = 'atlas-components.example';
const STORAGE_BUCKET = 'qms_documents';
export const DEFAULT_DEMO_PASSWORD = 'QualityPilot-demo-2026';

export interface DemoUser {
  email: string;
  name: string;
  role: 'admin' | 'user';
  clearance: Criticality;
}

/** Fictional people; the e-mail domain is reserved for examples (RFC 2606). */
export const DEMO_USERS: readonly DemoUser[] = [
  {
    email: `maya.okafor@${DEMO_EMAIL_DOMAIN}`,
    name: 'Maya Okafor',
    role: 'admin',
    clearance: 'high',
  },
  {
    email: `tomas.reyes@${DEMO_EMAIL_DOMAIN}`,
    name: 'Tomas Reyes',
    role: 'user',
    clearance: 'medium',
  },
  {
    email: `lena.brandt@${DEMO_EMAIL_DOMAIN}`,
    name: 'Lena Brandt',
    role: 'user',
    clearance: 'low',
  },
  // Colleagues named as action owners and process owners elsewhere in the demo workspace.
  // The internal auditors (Jonas Weber, Priya Nair, Daniel Reed, Maya Okafor) hold
  // High clearance, so they can read every record of the processes they audit.
  {
    email: `jonas.weber@${DEMO_EMAIL_DOMAIN}`,
    name: 'Jonas Weber',
    role: 'user',
    clearance: 'high',
  },
  {
    email: `priya.nair@${DEMO_EMAIL_DOMAIN}`,
    name: 'Priya Nair',
    role: 'user',
    clearance: 'high',
  },
  {
    email: `sofia.marin@${DEMO_EMAIL_DOMAIN}`,
    name: 'Sofia Marin',
    role: 'user',
    clearance: 'medium',
  },
  {
    email: `daniel.reed@${DEMO_EMAIL_DOMAIN}`,
    name: 'Daniel Reed',
    role: 'user',
    clearance: 'high',
  },
  {
    email: `grace.lee@${DEMO_EMAIL_DOMAIN}`,
    name: 'Grace Lee',
    role: 'user',
    clearance: 'low',
  },
];

const LOCAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'host.docker.internal',
  'supabase_kong_qms-ai-assistant',
]);

/** The seed writes users with a known password: never against a remote project. */
export function assertLocal(conn: Connection): void {
  const host = new URL(conn.url).hostname;
  if (!LOCAL_HOSTS.has(host))
    throw new Error(
      `Refusing to seed ${host}: the demo seed only runs against a local Supabase.`,
    );
}

export function demoFilePath(doc: Pick<CorpusDocument, 'fileName'>): string {
  return `${DEMO_PATH_PREFIX}${doc.fileName}`;
}

/** Tables holding records a demo user created, with the creator column. */
const DEMO_OWNED_RECORDS: ReadonlyArray<readonly [string, string]> = [
  ['audit_trail', 'user_id'],
  ['quality_actions', 'created_by'],
  ['eight_d_reports', 'created_by'],
  ['audit_programs', 'created_by'],
  ['pfmea_reports', 'user_id'],
  ['audit_checklists', 'user_id'],
];

/** Page size when listing auth users. */
const USERS_PER_PAGE = 200;

/** Number of demo documents already in the database (0 means not seeded). */
export async function demoDocumentCount(
  admin: SupabaseClient,
): Promise<number> {
  const { count, error } = await admin
    .from('documents')
    .select('id', { count: 'exact', head: true })
    .like('file_path', `${DEMO_PATH_PREFIX}%`);
  if (error)
    throw new Error(`Could not count demo documents: ${error.message}`);
  return count ?? 0;
}

export async function removeDemo(
  admin: SupabaseClient,
  log: (m: string) => void,
): Promise<void> {
  const { data: docs, error } = await admin
    .from('documents')
    .select('id, file_path')
    .like('file_path', `${DEMO_PATH_PREFIX}%`);
  if (error) throw new Error(`Could not list demo documents: ${error.message}`);
  const rows = (docs ?? []) as Array<{ id: string; file_path: string }>;
  if (rows.length > 0) {
    const { error: storageError } = await admin.storage
      .from(STORAGE_BUCKET)
      .remove(rows.map((d) => d.file_path));
    if (storageError)
      throw new Error(`Could not remove demo files: ${storageError.message}`);
    const { error: deleteError } = await admin
      .from('documents')
      .delete()
      .in(
        'id',
        rows.map((d) => d.id),
      );
    if (deleteError)
      throw new Error(
        `Could not remove demo documents: ${deleteError.message}`,
      );
  }

  // Every page is read before anything is deleted: deleting while paging
  // shifts the later pages and would skip users.
  const demoUsers: Array<{ id: string; email?: string }> = [];
  for (let page = 1; ; page++) {
    const { data, error: listError } = await admin.auth.admin.listUsers({
      page,
      perPage: USERS_PER_PAGE,
    });
    if (listError)
      throw new Error(`Could not list users: ${listError.message}`);
    demoUsers.push(
      ...data.users.filter((u) => u.email?.endsWith(`@${DEMO_EMAIL_DOMAIN}`)),
    );
    if (data.users.length < USERS_PER_PAGE) break;
  }

  for (const user of demoUsers) {
    // Quality records and audit-trail entries outlive a deleted user
    // (migration 20261222001000), so the demo user's records go first.
    for (const [table, column] of DEMO_OWNED_RECORDS) {
      const { error: recordError } = await admin
        .from(table)
        .delete()
        .eq(column, user.id);
      if (recordError)
        throw new Error(
          `Could not remove the ${table} rows of ${user.email}: ${recordError.message}`,
        );
    }
    const { error: userError } = await admin.auth.admin.deleteUser(user.id);
    if (userError)
      throw new Error(`Could not remove ${user.email}: ${userError.message}`);
  }
  // Insights have no owner: those citing a demo record lose their evidence
  // with it and go; an insight drafted from other records stays.
  const { data: insights, error: insightReadError } = await admin
    .from('continuous_improvement_insights')
    .select('id, linked_documents');
  if (insightReadError)
    throw new Error(`Could not read insights: ${insightReadError.message}`);
  const demoInsightIds = (insights ?? [])
    .filter((i: { linked_documents: unknown }) =>
      citesDemoRecord(i.linked_documents),
    )
    .map((i: { id: string }) => i.id);
  if (demoInsightIds.length > 0) {
    const { error: insightError } = await admin
      .from('continuous_improvement_insights')
      .delete()
      .in('id', demoInsightIds);
    if (insightError)
      throw new Error(`Could not remove insights: ${insightError.message}`);
  }
  const removedUsers = demoUsers.length;
  log(`Removed ${rows.length} demo documents and ${removedUsers} demo users.`);
}

/** Names that only demo records carry: 8D references, PFMEA processes and action titles. */
const DEMO_RECORD_NAMES: readonly string[] = [
  ...DEMO_EIGHT_DS.map((r) => r.reference),
  ...DEMO_PFMEAS.map((p) => p.process),
  ...DEMO_ACTIONS.map((a) => a.title),
];

/** Whether an insight's cited records (labels, or objects with a label) include a demo record. */
export function citesDemoRecord(linked: unknown): boolean {
  if (!Array.isArray(linked)) return false;
  return linked.some((entry) => {
    const label =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' && 'label' in entry
          ? String((entry as { label: unknown }).label)
          : '';
    return DEMO_RECORD_NAMES.some((name) => label.includes(name));
  });
}

/** Creates the demo users; returns their ids by email. */
export async function seedUsers(
  admin: SupabaseClient,
  password: string,
  log: (m: string) => void,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const user of DEMO_USERS) {
    const { data, error } = await admin.auth.admin.createUser({
      email: user.email,
      password,
      email_confirm: true,
      user_metadata: { name: user.name },
    });
    if (error || !data.user)
      throw new Error(`Could not create ${user.email}: ${error?.message}`);
    // Role and clearance are only writable by the service role (finding A.1b.9).
    const { error: accessError } = await admin
      .from('accounts')
      .update({
        name: user.name,
        role: user.role,
        criticality_level: user.clearance,
      })
      .eq('id', data.user.id);
    if (accessError)
      throw new Error(
        `Could not set access for ${user.email}: ${accessError.message}`,
      );
    log(`User ${user.email} (${user.role}, ${user.clearance} clearance)`);
    ids.set(user.email, data.user.id);
  }
  return ids;
}

export async function seedDocuments(
  admin: SupabaseClient,
  corpus: CorpusDocument[],
  log: (m: string) => void,
): Promise<void> {
  let chunks = 0;
  for (const doc of corpus) {
    const path = demoFilePath(doc);
    const text = `${doc.title}\n\n${doc.body}`;
    const { error: uploadError } = await admin.storage
      .from(STORAGE_BUCKET)
      .upload(path, new Blob([text], { type: 'text/markdown' }), {
        contentType: 'text/markdown',
        upsert: true,
      });
    if (uploadError)
      throw new Error(
        `Could not store ${doc.fileName}: ${uploadError.message}`,
      );
    const { data, error } = await admin
      .from('documents')
      .insert({
        title: `${doc.id} ${doc.title}`,
        file_path: path,
        criticality: doc.criticality,
        doc_type: doc.doc_type,
        language: 'en',
        site: doc.site,
        version: doc.version,
        owner: doc.owner,
        source: 'manual',
      })
      .select('id')
      .single();
    if (error)
      throw new Error(`Could not create document ${doc.id}: ${error.message}`);
    const result = await ingestDocumentText(admin, data.id as string, text);
    chunks += result.chunkCount;
  }
  log(
    `Ingested ${corpus.length} documents (${chunks} chunks) with the active embedding model.`,
  );
}
