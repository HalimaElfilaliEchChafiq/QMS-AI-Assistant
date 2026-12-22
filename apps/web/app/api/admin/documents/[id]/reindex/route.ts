/**
 * POST /api/admin/documents/[id]/reindex
 *
 * Re-extracts the stored file of one document and indexes it again with the
 * active embedding model, for example after a failed ingestion. The previous
 * chunks are replaced in one transaction.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import {
  ingestDocumentText,
  safeIngestionMessage,
} from '@kit/ingestion/pipeline';
import { extractTextFromBuffer } from '@kit/ingestion/text-extractor';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

import { recordAudit } from '~/lib/audit-trail';
import { DOCUMENTS_BUCKET } from '~/lib/server/documents';
import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const logger = await getLogger();
  try {
    const user = await verifyAdminForApi();
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { error: 'Invalid document id' },
        { status: 400 },
      );
    }

    const db = getSupabaseServerAdminClient();
    const { data: doc, error } = await db
      .from('documents')
      .select('id, title, file_path, source')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!doc)
      return NextResponse.json(
        { error: 'Document not found' },
        { status: 404 },
      );
    if (doc.source !== 'manual') {
      return NextResponse.json(
        {
          error: 'SharePoint documents are re-indexed by the SharePoint sync.',
        },
        { status: 409 },
      );
    }

    const { data: file, error: downloadError } = await db.storage
      .from(DOCUMENTS_BUCKET)
      .download(doc.file_path);
    if (downloadError || !file) {
      logger.error(
        { err: downloadError, documentId: id },
        'Stored file could not be downloaded',
      );
      return NextResponse.json(
        { error: 'The stored file could not be read.' },
        { status: 500 },
      );
    }
    const { text } = await extractTextFromBuffer(
      Buffer.from(await file.arrayBuffer()),
      doc.file_path,
    );

    await recordAudit({
      userId: user.id,
      action: 'document_reindex',
      documentId: id,
      summary: `Re-indexed: ${doc.title}`,
    });

    try {
      const result = await ingestDocumentText(db, id, text);
      return NextResponse.json({
        success: true,
        document: {
          id,
          ingestion_status: 'indexed',
          chunk_count: result.chunkCount,
        },
      });
    } catch (ingestError) {
      logger.warn({ err: ingestError, documentId: id }, 'Re-indexing failed');
      return NextResponse.json(
        {
          success: false,
          error: `Indexing failed: ${safeIngestionMessage(ingestError)}`,
        },
        { status: 502 },
      );
    }
  } catch (error) {
    if (error instanceof AdminAuthError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    logger.error({ err: error }, 'Document re-index failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}
