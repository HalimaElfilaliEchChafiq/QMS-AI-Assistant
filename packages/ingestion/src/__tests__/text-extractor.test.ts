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

describe('extractTextFromBuffer with the parser service', () => {
  const ok = (markdown: unknown, status = 200) =>
    vi.fn(
      async () =>
        new Response(JSON.stringify({ markdown }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

  it('posts the PDF bytes to /parse and returns the trimmed markdown', async () => {
    const fetchImpl = ok('\n| 10 | Casting receiving |\n');
    const result = await extractTextFromBuffer(Buffer.from('%PDF'), 'cp.pdf', {
      parserUrl: 'http://parser:8091/',
      fetchImpl,
    });
    expect(result).toEqual({
      text: '| 10 | Casting receiving |',
      format: 'pdf',
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('http://parser:8091/parse');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(Buffer.from(init.body as Uint8Array).toString()).toBe('%PDF');
  });

  it('falls back to pdf-parse and reports why when the service fails', async () => {
    for (const fetchImpl of [
      ok('x', 503),
      ok(null),
      vi.fn(async () => {
        throw new Error('connect ECONNREFUSED');
      }),
    ]) {
      const reasons: string[] = [];
      const result = await extractTextFromBuffer(Buffer.alloc(4), 'a.pdf', {
        parserUrl: 'http://parser:8091',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        onFallback: (r) => reasons.push(r),
      });
      expect(result).toEqual({ text: 'pdf text of 4 bytes', format: 'pdf' });
      expect(reasons).toHaveLength(1);
    }
  });

  it('uses pdf-parse without calling any service when no URL is set', async () => {
    const fetchImpl = ok('unused');
    const result = await extractTextFromBuffer(Buffer.alloc(2), 'a.pdf', {
      parserUrl: '',
      fetchImpl,
    });
    expect(result.text).toBe('pdf text of 2 bytes');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never sends non-PDF files to the service', async () => {
    const fetchImpl = ok('unused');
    await extractTextFromBuffer(Buffer.from('x'), 'a.docx', {
      parserUrl: 'http://parser:8091',
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
