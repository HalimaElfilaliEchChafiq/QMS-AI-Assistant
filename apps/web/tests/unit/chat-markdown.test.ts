import { describe, expect, it } from 'vitest';

import { nestItems, parseBlocks, plainMath } from '~/lib/chat-markdown';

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

describe('nestItems', () => {
  it('keeps the numbering of an ordered list when an item has a nested detail', () => {
    const [list] = parseBlocks('3. third\n  - detail\n4. fourth');
    expect(list?.kind).toBe('list');
    const entries = nestItems(list!.kind === 'list' ? list!.items : []);
    expect(entries.map((e) => e.text)).toEqual(['third', 'fourth']);
    expect(entries[0]!.children).toEqual([{ text: 'detail', depth: 1 }]);
  });

  it('makes a nested item with no parent a top-level entry', () => {
    expect(nestItems([{ text: 'orphan', depth: 1 }])).toEqual([
      { text: 'orphan', children: [] },
    ]);
  });
});

describe('plainMath', () => {
  it('turns the inline LaTeX a model wrote for a tolerance into plain text', () => {
    expect(
      plainMath(
        'The bore is $42.000 \\text{ mm}$ with a tolerance of $+0.025 / 0.000 \\text{ mm}$ [S2].',
      ),
    ).toBe('The bore is 42.000 mm with a tolerance of +0.025 / 0.000 mm [S2].');
  });

  it('maps symbol commands and thin spaces', () => {
    expect(plainMath('$20 \\pm 2\\,^\\circ C$ and $3 \\times 10$')).toBe(
      '20 \u00b1 2 \u00b0C and 3 \u00d7 10',
    );
    expect(plainMath('$x \\le 5$, $y \\geq 1$, $5 \\mu m$')).toBe(
      'x \u2264 5, y \u2265 1, 5 \u00b5 m',
    );
  });

  it('keeps plain dollar amounts and unknown commands', () => {
    expect(plainMath('It costs $5 and $10 per part.')).toBe(
      'It costs $5 and $10 per part.',
    );
    expect(plainMath('$\\alpha$')).toBe('\\alpha');
  });

  it('unwraps a text command written outside math delimiters', () => {
    expect(plainMath('Torque 12 \\text{Nm}')).toBe('Torque 12 Nm');
  });
});
