import 'server-only';

import { extractTextFromBuffer } from '@kit/ingestion/text-extractor';
import { getLogger } from '@kit/shared/logger';

/**
 * Text of an uploaded file. PDFs go to the layout-aware parser service when
 * PARSER_URL is set; when it fails, pdf-parse is used and a warning is logged,
 * so a parser outage is visible without failing the upload.
 */
export async function extractDocumentText(
  content: Buffer,
  fileName: string,
): ReturnType<typeof extractTextFromBuffer> {
  const logger = await getLogger();
  return extractTextFromBuffer(content, fileName, {
    onFallback: (reason) =>
      logger.warn(
        { reason, fileName },
        'Parser service failed; used pdf-parse',
      ),
  });
}
