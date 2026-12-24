/**
 * POST /api/admin/documents: upload a QMS document and index it.
 * GET  /api/admin/documents: list documents with their ingestion status.
 *
 * POST accepts multipart/form-data:
 *   - file: PDF, DOCX, TXT or MD (required)
 *   - criticality: low | medium | high (required)
 *   - title, doc_type, version, owner, site, language (optional)
 *
 * The file is stored, a document row is created, then its text is extracted,
 * chunked and embedded with the active embedding model so that it becomes
 * searchable immediately (finding N1). Ingestion status is stored on the
 * document; a failed ingestion keeps the document and reports the reason.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import {
  ingestDocumentText,
  safeIngestionMessage,
} from '@kit/ingestion/pipeline';
import {
  UNREADABLE_FILE_MESSAGE,
  extractTextFromBuffer,
} from '@kit/ingestion/text-extractor';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

import { recordAudit } from '~/lib/audit-trail';
import { DOCUMENTS_BUCKET } from '~/lib/server/documents';
import {
  AdminAuthError,
  verifyAdminForApi,
} from '~/lib/server/verify-admin-api';

const SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md'] as const;
/** Largest accepted upload: procedures and manuals, not scanned archives. */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const STORAGE_BUCKET = DOCUMENTS_BUCKET;

const metadataSchema = z.object({
  criticality: z.enum(['low', 'medium', 'high'], {
    errorMap: () => ({
      message: 'Criticality is required and must be one of: low, medium, high',
    }),
  }),
  title: z.string().trim().max(300).optional(),
  doc_type: z.string().trim().max(100).optional(),
  version: z.string().trim().max(50).default('v1'),
  owner: z.string().trim().max(200).optional(),
  site: z.string().trim().max(200).optional(),
  language: z.string().trim().min(2).max(10).default('en'),
});

function field(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** Keep letters, digits, dot, dash and underscore; never trust a client file name in a storage path. */
function safeStorageName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+/, '');
  return cleaned.slice(-120) || 'document';
}

function authError(error: unknown) {
  return error instanceof AdminAuthError
    ? NextResponse.json({ error: error.message }, { status: error.status })
    : null;
}

export async function POST(request: NextRequest) {
  const logger = await getLogger();
  try {
    const user = await verifyAdminForApi();
    const form = await request.formData();
    const file = form.get('file');

    const meta = metadataSchema.safeParse({
      criticality: field(form, 'criticality'),
      title: field(form, 'title'),
      doc_type: field(form, 'doc_type'),
      version: field(form, 'version'),
      owner: field(form, 'owner'),
      site: field(form, 'site'),
      language: field(form, 'language'),
    });
    if (!meta.success) {
      return NextResponse.json(
        { error: meta.error.issues[0]?.message ?? 'Invalid metadata' },
        { status: 400 },
      );
    }
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: 'A document file is required' },
        { status: 400 },
      );
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error: `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`,
        },
        { status: 413 },
      );
    }
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
      return NextResponse.json(
        {
          error: `Unsupported file type. Allowed: ${SUPPORTED_EXTENSIONS.join(', ')}`,
        },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    // Extract first: an unreadable file is rejected before anything is stored.
    let text: string;
    try {
      text = (
        await extractTextFromBuffer(buffer, file.name, {
          onFallback: (reason) =>
            logger.warn({ reason }, 'Parser service failed; used pdf-parse'),
        })
      ).text;
    } catch {
      return NextResponse.json(
        { error: UNREADABLE_FILE_MESSAGE },
        { status: 422 },
      );
    }

    const db = getSupabaseServerAdminClient();
    const storagePath = `uploads/${Date.now()}_${safeStorageName(file.name)}`;
    const { error: uploadError } = await db.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, buffer, {
        contentType: file.type || 'application/octet-stream',
        upsert: false,
      });
    if (uploadError) {
      logger.error({ err: uploadError }, 'Document storage upload failed');
      return NextResponse.json(
        { error: 'The file could not be stored. Try again.' },
        { status: 500 },
      );
    }

    const m = meta.data;
    const title = m.title ?? file.name.replace(/\.[^/.]+$/, '');
    const { data: doc, error: docError } = await db
      .from('documents')
      .insert({
        title,
        file_path: storagePath,
        criticality: m.criticality,
        doc_type: m.doc_type ?? null,
        version: m.version,
        owner: m.owner ?? null,
        site: m.site ?? null,
        language: m.language,
        source: 'manual',
      })
      .select('id')
      .single();
    if (docError || !doc) {
      await db.storage.from(STORAGE_BUCKET).remove([storagePath]);
      logger.error({ err: docError }, 'Document insert failed');
      return NextResponse.json(
        { error: 'The document could not be saved. Try again.' },
        { status: 500 },
      );
    }

    await recordAudit({
      userId: user.id,
      action: 'document_upload',
      documentId: doc.id,
      summary: `Uploaded: ${title} (${m.criticality.charAt(0).toUpperCase()}${m.criticality.slice(1)} criticality)`,
    });

    try {
      const result = await ingestDocumentText(db, doc.id, text);
      return NextResponse.json({
        success: true,
        document: {
          id: doc.id,
          title,
          criticality: m.criticality,
          ingestion_status: 'indexed',
          chunk_count: result.chunkCount,
        },
      });
    } catch (error) {
      logger.warn(
        { err: error, documentId: doc.id },
        'Document stored but indexing failed',
      );
      return NextResponse.json(
        {
          success: false,
          document: {
            id: doc.id,
            title,
            criticality: m.criticality,
            ingestion_status: 'failed',
          },
          error: `The document was saved but could not be indexed: ${safeIngestionMessage(error)} Fix the cause, then re-index it (POST /api/admin/documents/${doc.id}/reindex).`,
        },
        { status: 502 },
      );
    }
  } catch (error) {
    const auth = authError(error);
    if (auth) return auth;
    logger.error({ err: error }, 'Document upload failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}

export async function GET() {
  try {
    await verifyAdminForApi();
    const { data, error } = await getSupabaseServerAdminClient()
      .from('documents')
      .select(
        'id, title, criticality, doc_type, version, owner, site, language, source, ingested_at, updated_at, ingestion_status, chunk_count, ingestion_error, indexed_at, review_due',
      )
      .order('ingested_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({ documents: data });
  } catch (error) {
    const auth = authError(error);
    if (auth) return auth;
    return NextResponse.json(
      { error: 'Could not list documents' },
      { status: 500 },
    );
  }
}
