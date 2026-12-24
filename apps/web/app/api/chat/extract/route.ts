/**
 * POST /api/chat/extract
 *
 * Extracts text from a file attached to a chat message. The text is used as
 * context for that conversation only; it is not added to the document index.
 *   - PDF, DOCX, TXT, MD: local text extraction
 *   - Images: an OpenAI-compatible vision model in cloud mode
 *     (VISION_BASE_URL, VISION_MODEL, VISION_API_KEY); in local mode a short
 *     note explains that image analysis needs a vision model.
 */
import { NextRequest, NextResponse } from 'next/server';

import { UNREADABLE_FILE_MESSAGE } from '@kit/ingestion/text-extractor';
import { getDeploymentMode } from '@kit/llm/client';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { extractDocumentText } from '~/lib/server/extract-text';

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
const DEFAULT_VISION_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_VISION_MODEL = 'gpt-4o-mini';
const VISION_PROMPT =
  'Extract all text from this image. If it is a diagram, also describe its structure and relationships.';
const LOCAL_IMAGE_NOTE =
  '[Image attached. Image analysis needs a vision model, which is not configured in local mode. ' +
  'If the image contains text, upload it as a PDF or DOCX instead.]';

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
  const apiKey = process.env.VISION_API_KEY;
  if ((await getDeploymentMode()) !== 'cloud' || !apiKey)
    return LOCAL_IMAGE_NOTE;

  const url = `${(process.env.VISION_BASE_URL || DEFAULT_VISION_BASE_URL).replace(/\/+$/, '')}/chat/completions`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: process.env.VISION_MODEL || DEFAULT_VISION_MODEL,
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
