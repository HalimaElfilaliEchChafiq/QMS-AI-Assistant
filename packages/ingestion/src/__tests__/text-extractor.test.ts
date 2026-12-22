import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  UnsupportedFormatError,
  detectLanguage,
  extractText,
  extractTextFromBuffer,
} from '../text-extractor';

vi.mock('pdf-parse', () => ({
  default: vi.fn(async (buffer: Buffer) => ({
    text: `  pdf text of ${buffer.length} bytes \n`,
  })),
}));
vi.mock('mammoth', () => ({
  extractRawText: vi.fn(async ({ buffer }: { buffer: Buffer }) => ({
    value: `\n docx text of ${buffer.length} bytes `,
  })),
}));

describe('extractTextFromBuffer', () => {
  it('reads .txt and .md as trimmed UTF-8, case-insensitively', async () => {
    expect(
      await extractTextFromBuffer(
        Buffer.from('  Clause 7.1.5 \u00e9tape \n'),
        'WI-12.TXT',
      ),
    ).toEqual({ text: 'Clause 7.1.5 \u00e9tape', format: 'txt' });
    expect(
      await extractTextFromBuffer(Buffer.from('# Title\n'), 'notes.md'),
    ).toEqual({ text: '# Title', format: 'md' });
  });

  it('passes PDF and DOCX bytes to their parsers and trims the result', async () => {
    expect(await extractTextFromBuffer(Buffer.alloc(3), 'a.pdf')).toEqual({
      text: 'pdf text of 3 bytes',
      format: 'pdf',
    });
    expect(await extractTextFromBuffer(Buffer.alloc(5), 'b.docx')).toEqual({
      text: 'docx text of 5 bytes',
      format: 'docx',
    });
  });

  it('rejects other formats with the supported list', async () => {
    await expect(
      extractTextFromBuffer(Buffer.alloc(1), 'sheet.xlsx'),
    ).rejects.toThrow(
      'Unsupported file format: .xlsx. Supported: .pdf, .docx, .txt, .md',
    );
    await expect(
      extractTextFromBuffer(Buffer.alloc(1), 'README'),
    ).rejects.toBeInstanceOf(UnsupportedFormatError);
  });
});

describe('extractText', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'qms-extract-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads a file from disk', async () => {
    const file = join(dir, 'procedure.md');
    await writeFile(file, '\n## 4.2 Acceptance criteria\n');
    expect(await extractText(file)).toEqual({
      text: '## 4.2 Acceptance criteria',
      format: 'md',
    });
  });

  it('checks the extension before touching the file', async () => {
    await expect(extractText(join(dir, 'missing.exe'))).rejects.toBeInstanceOf(
      UnsupportedFormatError,
    );
  });
});

describe('detectLanguage', () => {
  it('recognises English and French text', () => {
    expect(
      detectLanguage(
        'The operator is responsible for the check that was planned, and this record will be kept.',
      ),
    ).toBe('en');
    expect(
      detectLanguage(
        "Le contr\u00f4le est r\u00e9alis\u00e9 par l'op\u00e9rateur dans la zone de production avec une jauge.",
      ),
    ).toBe('fr');
  });

  it('returns unknown when neither language dominates', () => {
    expect(detectLanguage('12345 67890')).toBe('unknown');
  });
});
