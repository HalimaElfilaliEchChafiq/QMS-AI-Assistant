import { describe, expect, it } from 'vitest';

import { decodeRouteParam } from '../../lib/route-param';

describe('decodeRouteParam', () => {
  it('decodes a percent-encoded param once', () => {
    expect(decodeRouteParam('HSG-100%20housing%20line')).toBe(
      'HSG-100 housing line',
    );
    expect(decodeRouteParam('100%2525')).toBe('100%25');
  });

  it('returns null for a malformed sequence instead of throwing', () => {
    expect(decodeRouteParam('%E0%A4%A')).toBeNull();
    expect(decodeRouteParam('100%')).toBeNull();
  });
});
