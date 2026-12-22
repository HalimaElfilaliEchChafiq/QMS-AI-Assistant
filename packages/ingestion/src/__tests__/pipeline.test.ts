import { describe, expect, it } from 'vitest';

import { quoteFilterValue } from '../pipeline';

describe('quoteFilterValue', () => {
  it('wraps the value in double quotes so PostgREST reads reserved characters literally', () => {
    expect(quoteFilterValue('ollama/qwen3-embedding:0.6b')).toBe(
      '"ollama/qwen3-embedding:0.6b"',
    );
    expect(quoteFilterValue('a,b(c)')).toBe('"a,b(c)"');
  });

  it('escapes embedded quotes and backslashes', () => {
    expect(quoteFilterValue('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteFilterValue('back\\slash')).toBe('"back\\\\slash"');
  });
});
