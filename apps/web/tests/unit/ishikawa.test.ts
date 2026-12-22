import { describe, expect, it } from 'vitest';

import { wrapCause } from '../../lib/ishikawa';

describe('wrapCause', () => {
  it('keeps a short cause on one line', () => {
    expect(wrapCause('Worn O-ring insertion tool')).toEqual([
      'Worn O-ring insertion tool',
    ]);
  });

  it('wraps on word boundaries', () => {
    expect(
      wrapCause('O-ring hardness at the low end of the tolerance'),
    ).toEqual(['O-ring hardness at the low end of', 'the tolerance']);
  });

  it('ends with an ellipsis when the text needs more lines than allowed', () => {
    const lines = wrapCause(
      'one two three four five six seven eight nine ten',
      10,
      2,
    );
    expect(lines).toEqual(['one two', 'three...']);
  });

  it('cuts a word longer than a line', () => {
    expect(wrapCause('Pneumonoultramicroscopic', 10, 2)).toEqual([
      'Pneumon...',
    ]);
  });

  it('returns no line for blank text', () => {
    expect(wrapCause('   ')).toEqual([]);
  });

  it('never returns a line longer than the limit or more lines than allowed', () => {
    const samples = [
      'a',
      'Leak-test limit copied from another variant and never reviewed by anyone at all',
      'x'.repeat(90),
      'word '.repeat(40),
    ];
    for (const text of samples) {
      for (const [perLine, maxLines] of [
        [10, 1],
        [20, 2],
        [34, 3],
      ] as const) {
        const lines = wrapCause(text, perLine, maxLines);
        expect(lines.length).toBeLessThanOrEqual(maxLines);
        for (const line of lines)
          expect(line.length).toBeLessThanOrEqual(perLine);
      }
    }
  });
});
