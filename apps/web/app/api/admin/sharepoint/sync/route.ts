/**
 * POST /api/admin/sharepoint/sync  (administrators only)
 *
 * Synchronises the configured SharePoint library into the QMS document base.
 * The rules (criticality from audience on every sync, in-place updates with
 * atomic chunk replacement, retry of failed indexing, duplicate and deletion
 * clean-up) live in @kit/ingestion/sharepoint-sync; this route wires them to
 * Microsoft Graph, the database and storage, and writes the audit trail.
 */
import { NextResponse } from 'next/server';

import { defaultChunker, ingestDocumentText } from '@kit/ingestion/pipeline';
import {
  type SharePointConfig,
  downloadFile,
  getFilePermissions,
  listDriveItems,
  loadSharePointConfig,
} from '@kit/ingestion/sharepoint-connector';
import {
  type AudiencePolicy,
  loadAudiencePolicy,
} from '@kit/ingestion/sharepoint-permissions';
import {
  type SharePointSyncStore,
  type StoredSharePointDocument,
  syncSharePoint,
} from '@kit/ingestion/sharepoint-sync';
import {
  detectLanguage,
  extractTextFromBuffer,
} from '@kit/ingestion/text-extractor';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

const STORAGE_BUCKET = 'qms_documents';

async function verifyAdmin() {
  const {
    data: { user },
    error,
  } = await getSupabaseServerClient().auth.getUser();
  if (error || !user) return null;
  const { data: account } = await getSupabaseServerAdminClient()
    .from('accounts')
    .select('role')
    .eq('id', user.id)
    .single();
  return account?.role === 'admin' ? user : null;
}

function databaseStore(): SharePointSyncStore {
  const db = getSupabaseServerAdminClient();
  const check = (error: { message: string } | null, what: string) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  return {
    async listDocuments() {
      const { data, error } = await db
        .from('documents')
        .select(
          'id, file_path, criticality, ingestion_status, indexed_at, updated_at',
        )
        .eq('source', 'sharepoint');
      check(error, 'Could not read SharePoint documents');
      return (data ?? []) as StoredSharePointDocument[];
    },
    async insertDocument(row) {
      const { data, error } = await db
        .from('documents')
        .insert({
          ...row,
          doc_type: null,
          version: 'v1',
          owner: null,
          site: null,
          source: 'sharepoint' as const,
        })
        .select('id')
        .single();
      check(error, 'Could not create the document');
      return data!.id;
    },
    async updateDocument(id, patch) {
      const { error } = await db.from('documents').update(patch).eq('id', id);
      check(error, 'Could not update the document');
    },
    async deleteDocuments(ids) {
      const { error } = await db.from('documents').delete().in('id', ids);
      check(error, 'Could not delete documents');
    },
    async index(id, text) {
      await ingestDocumentText(db, id, text, {
        chunker: (body, context) =>
          defaultChunker(body, context).map((chunk) => ({
            ...chunk,
            metadata: { ...chunk.metadata, source: 'sharepoint' },
          })),
      });
    },
    async storeFile(path, content, contentType) {
      const { error } = await db.storage
        .from(STORAGE_BUCKET)
        .upload(path, content, { contentType, upsert: true });
      check(error, 'Upload failed');
    },
    async removeFiles(paths) {
      if (paths.length === 0) return;
      const { error } = await db.storage.from(STORAGE_BUCKET).remove(paths);
      check(error, 'Could not delete stored files');
    },
  };
}

export async function POST() {
  const user = await verifyAdmin();
  if (!user)
    return NextResponse.json(
      { error: 'Forbidden: administrator access required' },
      { status: 403 },
    );

  // Configuration errors stop the sync before any document is touched.
  let config: SharePointConfig;
  let policy: AudiencePolicy;
  try {
    config = loadSharePointConfig();
    policy = loadAudiencePolicy();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Configuration error' },
      { status: 400 },
    );
  }

  const logger = await getLogger();
  try {
    const result = await syncSharePoint({
      policy,
      detectLanguage,
      extract: extractTextFromBuffer,
      store: databaseStore(),
      source: {
        list: () => listDriveItems(config),
        download: (itemId) => downloadFile(config, itemId),
        permissions: (itemId) => getFilePermissions(config, itemId),
      },
    });

    const audit = [
      ...result.changes.map((c) => ({
        user_id: user.id,
        action: 'sharepoint_sync',
        document_id:
          c.action === 'removed' || c.action === 'duplicate-removed'
            ? null
            : c.documentId,
        query: `SharePoint ${c.action}: ${c.fileName}${c.criticality ? ` (${c.criticality})` : ''}`,
      })),
      {
        user_id: user.id,
        action: 'sharepoint_sync_complete',
        document_id: null,
        query: `SharePoint sync: ${result.newFiles} new, ${result.updatedFiles} updated, ${result.criticalityChanges} criticality changes, ${result.removedFiles} removed, ${result.duplicatesRemoved} duplicates removed, ${result.skippedFiles} unchanged, ${result.errors.length} errors`,
      },
    ];
    const { error: auditError } = await getSupabaseServerAdminClient()
      .from('audit_trail')
      .insert(audit);
    if (auditError)
      logger.error(
        { error: auditError.message },
        'SharePoint sync audit trail could not be written',
      );

    return NextResponse.json({ success: true, result });
  } catch (error) {
    logger.error({ error }, 'SharePoint sync failed');
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Sync failed' },
      { status: 500 },
    );
  }
}
