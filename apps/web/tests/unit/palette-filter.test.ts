import { describe, expect, it } from 'vitest';

import { paletteMatch } from '~/lib/palette-filter';

describe('paletteMatch', () => {
  it('matches whole substrings, not scattered letters', () => {
    expect(
      paletteMatch('8D 8D-2026-017 Housing leak at end-of-line test', 'leak'),
    ).toBe(1);
    expect(paletteMatch('PFMEA PKG-050 packaging and labelling', 'leak')).toBe(
      0,
    );
  });

  it('needs every word, in any order, ignoring case', () => {
    expect(paletteMatch('PFMEA HSG-100 housing line', 'housing hsg')).toBe(1);
    expect(paletteMatch('PFMEA HSG-100 housing line', 'housing asm')).toBe(0);
  });

  it('matches everything for an empty search', () => {
    expect(paletteMatch('Cockpit', '  ')).toBe(1);
  });
});
