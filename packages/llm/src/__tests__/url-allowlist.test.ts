import { describe, expect, it } from 'vitest';

import { DisallowedUrlError, assertAllowedLocalLlmUrl } from '../url-allowlist';

describe('assertAllowedLocalLlmUrl', () => {
  it.each([
    ['http://127.0.0.1:11434', 'http://127.0.0.1:11434'],
    ['http://localhost:11434/', 'http://localhost:11434'],
    ['http://ollama:11434', 'http://ollama:11434'],
    ['http://host.docker.internal:11434', 'http://host.docker.internal:11434'],
    ['https://LOCALHOST:11434', 'https://localhost:11434'],
  ])('accepts %s', (input, origin) => {
    expect(assertAllowedLocalLlmUrl(input)).toBe(origin);
  });

  it.each([
    'http://169.254.169.254/latest/meta-data',
    'http://169.254.169.254',
    'http://10.0.0.5:11434',
    'http://supabase_db:5432',
    'http://localhost.evil.com:11434',
    'http://user:pass@localhost:11434',
    'http://localhost:11434/api/chat',
    'http://localhost:11434/?x=1',
    'file:///etc/passwd',
    'gopher://localhost:11434',
    'not a url',
    'http://[::1]:11434',
    'http://localhost',
    'https://localhost',
    'http://127.0.0.1:5432',
    'http://ollama:54321',
  ])('rejects %s', (input) => {
    expect(() => assertAllowedLocalLlmUrl(input)).toThrow(DisallowedUrlError);
  });

  it('accepts a custom allow-list', () => {
    expect(assertAllowedLocalLlmUrl('http://gpu-box:11434', ['gpu-box'])).toBe(
      'http://gpu-box:11434',
    );
  });

  it('accepts a custom port list', () => {
    expect(
      assertAllowedLocalLlmUrl('http://localhost:8080', undefined, [8080]),
    ).toBe('http://localhost:8080');
  });
});
