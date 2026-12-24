/**
 * GET  /api/qms/verify  Requirements that a document can be verified against.
 * POST /api/qms/verify  Check an uploaded procedure against selected clauses.
 *
 * The file is read in memory and never stored. The result is a gap list:
 * for each requirement, met / partial / missing / needs-review with the
 * quoted passage. Evidence quotes are checked word for word by
 * @kit/quality/verification, so a model cannot cite text that is not there.
 */
import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import {
  UNREADABLE_FILE_MESSAGE,
  UnsupportedFormatError,
} from '@kit/ingestion/text-extractor';
import { createLLMProvider } from '@kit/llm/client';
import {
  type Requirement,
  StandardSchema,
  findRequirement,
  inScope,
  requirementsFor,
} from '@kit/quality/requirements';
import { verifyDocument } from '@kit/quality/verification';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import { documentCode } from '~/lib/document-code';
import { extractDocumentText } from '~/lib/server/extract-text';
import { llmUnavailableResponse } from '~/lib/server/llm-errors';

/** One model call per clause (two with repair): keep a request within about a minute locally. */
const MAX_CLAUSES = 12;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

const formSchema = z.object({
  standard: StandardSchema.default('IATF16949'),
  clauses: z
    .string()
    .transform((s) => [
      ...new Set(
        s
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
      ),
    ])
    .pipe(
      z
        .array(z.string())
        .min(1, 'Select at least one clause.')
        .max(MAX_CLAUSES, `Select at most ${MAX_CLAUSES} clauses.`),
    ),
});

async function currentUser() {
  const supabase = getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export async function GET() {
  if (!(await currentUser()))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const requirements = requirementsFor('IATF16949').map(
    ({ standard, clause, title, summary }) => ({
      standard,
      clause,
      title,
      summary,
    }),
  );
  return NextResponse.json({ requirements, maxClauses: MAX_CLAUSES });
}

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Refuse oversized bodies before parsing them; the multipart overhead allowance keeps
  // a file just under the limit acceptable.
  // A body without a declared length (chunked upload) is refused, so the parser
  // never buffers an unbounded request.
  const declaredHeader = request.headers.get('content-length');
  const declaredLength =
    declaredHeader === null ? Number.NaN : Number(declaredHeader);
  if (!Number.isInteger(declaredLength) || declaredLength < 0) {
    return NextResponse.json(
      {
        error: 'Send the file as a normal upload with a Content-Length header.',
      },
      { status: 411 },
    );
  }
  if (declaredLength > MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return NextResponse.json(
      { error: 'The file is larger than 10 MB.' },
      { status: 413 },
    );
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        error:
          'The upload could not be read; send the procedure as a multipart form.',
      },
      { status: 400 },
    );
  }
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: 'Attach the procedure to verify.' },
      { status: 400 },
    );
  }
  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json(
      { error: 'The file is larger than 10 MB.' },
      { status: 400 },
    );
  }
  const parsed = formSchema.safeParse({
    standard: formData.get('standard') ?? undefined,
    clauses: formData.get('clauses') ?? '',
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  }

  const { standard, clauses } = parsed.data;
  const requirements: Requirement[] = [];
  for (const clause of clauses) {
    const requirement = findRequirement(clause);
    if (!requirement || !inScope(requirement, standard)) {
      return NextResponse.json(
        {
          error: `Clause ${clause} is not a ${standard} requirement of the catalogue.`,
        },
        { status: 400 },
      );
    }
    requirements.push(requirement);
  }

  let text: string;
  try {
    ({ text } = await extractDocumentText(
      Buffer.from(await file.arrayBuffer()),
      file.name,
    ));
  } catch (error) {
    if (error instanceof UnsupportedFormatError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    // A damaged or password-protected file: the parser's own message is not shown.
    (await getLogger()).warn({ error, file: file.name }, 'Unreadable file');
    return NextResponse.json(
      { error: UNREADABLE_FILE_MESSAGE },
      { status: 422 },
    );
  }
  if (!text.trim()) {
    return NextResponse.json(
      {
        error:
          'No text could be extracted from the file. Scanned PDFs need OCR first.',
      },
      { status: 400 },
    );
  }

  const logger = await getLogger();
  try {
    const llm = await createLLMProvider();
    const result = await verifyDocument(
      llm,
      text,
      requirements,
      request.signal,
    );

    // The library title of the document the file is named after, read in the
    // user's own session: a document above their clearance lends no title.
    const code = documentCode(file.name);
    let documentTitle: string | null = null;
    if (code) {
      const { data, error: titleError } = await getSupabaseServerClient()
        .from('documents')
        .select('title')
        // Pattern characters are escaped, so the match never rests on the
        // shape documentCode() happens to allow; the newest version wins.
        .ilike('title', `${code.replace(/[\\%_]/g, '\\$&')} %`)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (titleError)
        logger.warn(
          { error: titleError, code },
          'Document title lookup failed',
        );
      documentTitle = (data as { title: string } | null)?.title ?? null;
    }

    await recordAudit({
      userId: user.id,
      action: 'verify_document',
      summary: `Checked ${file.name} against ${clauses.join(', ')}`,
    });

    return NextResponse.json({
      fileName: file.name,
      documentTitle,
      standard,
      model: llm.model,
      ...result,
      documentPersisted: false,
    });
  } catch (error) {
    const unavailable = llmUnavailableResponse(
      error,
      logger,
      'Document verification',
    );
    if (unavailable) return unavailable;
    logger.error({ error }, 'Document verification failed');
    return NextResponse.json(
      { error: 'Verification failed.' },
      { status: 500 },
    );
  }
}
