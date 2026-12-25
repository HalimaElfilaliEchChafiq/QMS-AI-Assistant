/**
 * POST /api/chat/extract
 *
 * Extracts text from a file attached to a chat message. The text is used as
 * context for that conversation only; it is not added to the document index.
 *   - PDF, DOCX, TXT, MD: local text extraction
 *   - Images (screenshots, photos of labels or drawings): a vision model, in
 *     cloud mode an OpenAI-compatible endpoint (VISION_API_KEY), in local mode
 *     VISION_LOCAL_MODEL on Ollama (see ~/lib/server/vision-target). Without
 *     one, a short note explains that image analysis needs a vision model.
 */
import { NextRequest, NextResponse } from 'next/server';

import { UNREADABLE_FILE_MESSAGE } from '@kit/ingestion/text-extractor';
import { getDeploymentMode, readLlmConfig } from '@kit/llm/client';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { extractDocumentText } from '~/lib/server/extract-text';
import { resolveVisionTarget } from '~/lib/server/vision-target';

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const DOCUMENT_EXTENSIONS = new Set(['.pdf', '.docx', '.txt', '.md']);
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const VISION_TIMEOUT_MS = 90_000;
const VISION_MAX_TOKENS = 4096;
const VISION_PROMPT =
  'Extract all text from this image. If it is a diagram, also describe its structure and relationships.';
const LOCAL_IMAGE_NOTE =
  '[Image attached. Image analysis needs a vision model, which is not configured. ' +
  'Set VISION_LOCAL_MODEL (local mode) or VISION_API_KEY (cloud mode), or upload the text as a PDF or DOCX.]';

class ExtractionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function extensionOf(filename: string): string {
  const index = filename.lastIndexOf('.');
  return index >= 0 ? filename.slice(index).toLowerCase() : '';
}

export async function POST(request: NextRequest) {
  const logger = await getLogger();
  try {
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: 'File too large (max 10 MB)' },
        { status: 413 },
      );
    }

    const ext = extensionOf(file.name);
    const buffer = Buffer.from(await file.arrayBuffer());
    const imageType = IMAGE_TYPES[ext];

    if (imageType) {
      const text = await describeImage(buffer, imageType, logger);
      return NextResponse.json({
        text,
        fileType: 'image',
        fileName: file.name,
      });
    }
    if (DOCUMENT_EXTENSIONS.has(ext)) {
      const result = await extractDocumentText(buffer, file.name).catch(
        (error: unknown) => {
          logger.warn({ error, file: file.name }, 'Unreadable file');
          throw new ExtractionError(UNREADABLE_FILE_MESSAGE, 422);
        },
      );
      return NextResponse.json({
        text: result.text,
        fileType: result.format,
        fileName: file.name,
      });
    }
    return NextResponse.json(
      {
        error: `Unsupported file type ${ext || '(none)'}. Supported: .pdf, .docx, .txt, .md, .png, .jpg, .jpeg, .webp`,
      },
      { status: 400 },
    );
  } catch (error) {
    if (error instanceof ExtractionError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    logger.error({ error }, 'Text extraction failed');
    return NextResponse.json(
      { error: 'Text extraction failed' },
      { status: 500 },
    );
  }
}

async function describeImage(
  buffer: Buffer,
  mimeType: string,
  logger: Awaited<ReturnType<typeof getLogger>>,
): Promise<string> {
  const target = resolveVisionTarget(
    await getDeploymentMode(),
    await readLlmConfig(),
    process.env,
  );
  if (!target) return LOCAL_IMAGE_NOTE;

  const response = await fetch(target.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: target.model,
      max_tokens: VISION_MAX_TOKENS,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: VISION_PROMPT },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${buffer.toString('base64')}`,
              },
            },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
  }).catch((error: unknown) => {
    logger.warn({ error }, 'Vision service unreachable');
    throw new ExtractionError('The image analysis service is unreachable', 503);
  });

  if (!response.ok) {
    logger.error(
      { status: response.status, detail: await response.text() },
      'Vision service error',
    );
    throw new ExtractionError(
      `Image analysis service returned HTTP ${response.status}`,
      502,
    );
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content)
    throw new ExtractionError(
      'The image analysis service returned no text',
      502,
    );
  return content;
}
