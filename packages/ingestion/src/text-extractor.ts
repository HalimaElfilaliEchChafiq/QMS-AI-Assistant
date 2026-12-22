/**
 * -------------------------------------------------------
 * Text Extractor Module
 * Extracts text from PDF, DOCX, and plain text files.
 * -------------------------------------------------------
 */
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

export interface ExtractedText {
  /** The extracted raw text content */
  text: string;
  /** Detected file format */
  format: 'pdf' | 'docx' | 'txt' | 'md' | 'unknown';
}

const SUPPORTED = ['.pdf', '.docx', '.txt', '.md'] as const;
type SupportedExtension = (typeof SUPPORTED)[number];

/** What a user is told when a supported file cannot be parsed (damaged, encrypted). */
export const UNREADABLE_FILE_MESSAGE =
  'The file could not be read. It may be damaged or password-protected; check that it opens, then upload it again.';

export class UnsupportedFormatError extends Error {
  constructor(readonly extension: string) {
    super(
      `Unsupported file format: ${extension || '(none)'}. Supported: ${SUPPORTED.join(', ')}`,
    );
    this.name = 'UnsupportedFormatError';
  }
}

function supportedExtension(filename: string): SupportedExtension {
  const ext = extname(filename).toLowerCase();
  if (!(SUPPORTED as readonly string[]).includes(ext))
    throw new UnsupportedFormatError(ext);
  return ext as SupportedExtension;
}

/**
 * Extract text from a file based on its extension (.pdf via pdf-parse,
 * .docx via mammoth, .txt and .md as UTF-8). The extension is checked before
 * the file is read.
 */
export async function extractText(filePath: string): Promise<ExtractedText> {
  supportedExtension(filePath);
  return extractTextFromBuffer(await readFile(filePath), filePath);
}

/**
 * Extract text from an in-memory buffer; the filename's extension selects the
 * format. Used for uploads that are not persisted (Verify mode) and for files
 * downloaded from SharePoint.
 */
export async function extractTextFromBuffer(
  buffer: Buffer,
  filename: string,
): Promise<ExtractedText> {
  const ext = supportedExtension(filename);
  switch (ext) {
    case '.pdf': {
      const pdfParse = (await import('pdf-parse')).default;
      const data = await pdfParse(buffer);
      return { text: data.text.trim(), format: 'pdf' };
    }
    case '.docx': {
      const mammoth = await import('mammoth');
      const result = await mammoth.extractRawText({ buffer });
      return { text: result.value.trim(), format: 'docx' };
    }
    case '.txt':
    case '.md':
      return {
        text: buffer.toString('utf-8').trim(),
        format: ext === '.md' ? 'md' : 'txt',
      };
  }
}

/**
 * Detect language heuristic (simple, based on word frequency).
 * Returns 'fr' for French, 'en' for English, or 'unknown'.
 */
export function detectLanguage(text: string): string {
  const sample = text.slice(0, 2000).toLowerCase();

  const frenchMarkers = [
    'le ',
    'la ',
    'les ',
    'des ',
    'un ',
    'une ',
    'est ',
    'sont ',
    'dans ',
    'pour ',
    'avec ',
    'que ',
    'qui ',
    'ce ',
    'cette ',
    'sur ',
    'du ',
    'au ',
    'aux ',
    "l'",
    "d'",
    "n'",
    'é',
    'è',
    'ê',
    'à',
    'ù',
    'ç',
    'î',
    'ô',
  ];

  const englishMarkers = [
    'the ',
    'is ',
    'are ',
    'was ',
    'were ',
    'have ',
    'has ',
    'had ',
    'been ',
    'with ',
    'this ',
    'that ',
    'from ',
    'they ',
    'which ',
    'will ',
    'would ',
    'could ',
    'should ',
  ];

  let frScore = 0;
  let enScore = 0;

  for (const marker of frenchMarkers) {
    if (sample.includes(marker)) frScore++;
  }
  for (const marker of englishMarkers) {
    if (sample.includes(marker)) enScore++;
  }

  if (frScore > enScore) return 'fr';
  if (enScore > frScore) return 'en';
  return 'unknown';
}
