import { describe, expect, it } from 'vitest';

import { parseBlocks } from '~/lib/chat-markdown';

describe('parseBlocks', () => {
  it('groups consecutive bullets into one list, even across a blank line', () => {
    expect(parseBlocks('- one [S1]\n- two\n\n- three')).toEqual([
      {
        kind: 'list',
        ordered: false,
        start: 1,
        items: [
          { text: 'one [S1]', depth: 0 },
          { text: 'two', depth: 0 },
          { text: 'three', depth: 0 },
        ],
      },
    ]);
  });

  it('keeps the first number of an ordered list and the depth of nested items', () => {
    const [list] = parseBlocks('3. third\n  - detail\n4. fourth');
    expect(list).toEqual({
      kind: 'list',
      ordered: true,
      start: 3,
      items: [
        { text: 'third', depth: 0 },
        { text: 'detail', depth: 1 },
        { text: 'fourth', depth: 0 },
      ],
    });
  });

  it('splits lists of different kinds and paragraphs around them', () => {
    expect(parseBlocks('Intro\n- a\n1. b\nOutro').map((b) => b.kind)).toEqual([
      'paragraph',
      'list',
      'list',
      'paragraph',
    ]);
  });

  it('reads headings, code fences and unclosed fences, with single gaps between blocks', () => {
    expect(
      parseBlocks('\n\n## Scope\n\n\nText\n```\nx = 1\n```\n```\nopen'),
    ).toEqual([
      { kind: 'heading', text: 'Scope' },
      { kind: 'gap' },
      { kind: 'paragraph', text: 'Text' },
      { kind: 'code', text: 'x = 1' },
      { kind: 'code', text: 'open' },
    ]);
  });
});
