import { afterEach, describe, expect, it, vi } from 'vitest';

const warn = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@kit/shared/logger', () => ({
  getLogger: async () => ({ warn, error: vi.fn(), info: vi.fn() }),
}));

const { extractDocumentText } = await import('~/lib/server/extract-text');

const PDF = Buffer.from('%PDF-1.7 not a real document');

describe('extractDocumentText', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    warn.mockClear();
  });

  it('logs a warning with the file name when the parser service fails', async () => {
    vi.stubEnv('PARSER_URL', 'http://127.0.0.1:8091');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 503 })),
    );
    // pdf-parse then fails on the fake PDF; only the warning matters here.
    await extractDocumentText(PDF, 'PR-QA-08.pdf').catch(() => undefined);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ fileName: 'PR-QA-08.pdf' });
    expect(warn.mock.calls[0]?.[1]).toBe(
      'Parser service failed; used pdf-parse',
    );
  });

  it('logs nothing for a text file', async () => {
    vi.stubEnv('PARSER_URL', 'http://127.0.0.1:8091');
    const result = await extractDocumentText(
      Buffer.from('Clause 7.1.5 Measurement resources'),
      'note.txt',
    );
    expect(result.text).toContain('7.1.5');
    expect(warn).not.toHaveBeenCalled();
  });
});
