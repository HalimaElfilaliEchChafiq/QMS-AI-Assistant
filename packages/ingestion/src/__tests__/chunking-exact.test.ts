import { describe, expect, it } from 'vitest';

import {
  chunkText,
  splitIntoParagraphs,
  splitIntoSentences,
} from '../chunking';

// Exact outputs of the paragraph chunker on small inputs. The property tests in
// chunking.test.ts check invariants; these pin the behaviour of each rule.
const contents = (text: string, targetSize: number, overlapPercent: number) =>
  chunkText(text, { targetSize, overlapPercent }).map((c) => c.content);

describe('splitIntoSentences', () => {
  it('splits after . ! and ? when an uppercase letter follows', () => {
    expect(
      splitIntoSentences('First rule. Second rule! Third rule? fourth'),
    ).toEqual(['First rule.', 'Second rule!', 'Third rule? fourth']);
  });

  it('absorbs runs of whitespace between sentences', () => {
    expect(splitIntoSentences('First rule.   Second rule.')).toEqual([
      'First rule.',
      'Second rule.',
    ]);
  });

  it('does not split inside a decimal number', () => {
    expect(splitIntoSentences('Value 1.5 Mpa. Next')).toEqual([
      'Value 1.5 Mpa.',
      'Next',
    ]);
  });

  it('falls back to splitting after a period when no uppercase letter follows', () => {
    expect(
      splitIntoSentences('gauge r&r is done.  then the report.   end'),
    ).toEqual(['gauge r&r is done.', 'then the report.', 'end']);
  });

  it('drops the empty piece left by trailing whitespace in the fallback', () => {
    expect(splitIntoSentences('one. two. ')).toEqual(['one.', 'two.']);
  });

  it('returns a single sentence unchanged', () => {
    expect(splitIntoSentences('no boundary here')).toEqual([
      'no boundary here',
    ]);
  });
});

describe('splitIntoParagraphs', () => {
  it('splits on blank lines, trims and drops empty paragraphs', () => {
    expect(splitIntoParagraphs('  a \n \n\n b\n\n\n')).toEqual(['a', 'b']);
  });
});

describe('chunkText', () => {
  const sentences = Array.from(
    { length: 6 },
    (_, i) => `Alpha sentence number ${i} ends here.`,
  ).join(' ');

  it('groups sentences of a long paragraph up to the target size', () => {
    expect(contents(sentences, 100, 0)).toEqual([
      'Alpha sentence number 0 ends here. Alpha sentence number 1 ends here.',
      'Alpha sentence number 2 ends here. Alpha sentence number 3 ends here.',
      'Alpha sentence number 4 ends here. Alpha sentence number 5 ends here.',
    ]);
  });

  it('prepends the tail of the previous chunk, starting after its last sentence boundary', () => {
    expect(contents(sentences, 100, 0.3)).toEqual([
      'Alpha sentence number 0 ends here. Alpha sentence number 1 ends here.',
      'number 1 ends here. Alpha sentence number 2 ends here. Alpha sentence number 3 ends here.',
      'number 3 ends here. Alpha sentence number 4 ends here. Alpha sentence number 5 ends here.',
    ]);
  });

  it('starts the overlap at the sentence after the boundary when enough text remains', () => {
    expect(
      contents('Abcdefghijkl. Mn op.\n\nNext paragraph here', 21, 0.5),
    ).toEqual(['Abcdefghijkl. Mn op.', 'Mn op. Next paragraph here']);
  });

  it('keeps the whole overlap zone when the text after the boundary is too short', () => {
    expect(
      contents('Abcdefghijklmnopq. Z\n\nNext paragraph here', 21, 0.5),
    ).toEqual(['Abcdefghijklmnopq. Z', 'klmnopq. Z Next paragraph here']);
  });

  it('uses the whole overlap zone when it has no sentence boundary', () => {
    expect(
      contents('Abcdefghijklmnopq    \n\nNext paragraph here', 21, 0.2),
    ).toEqual(['Abcdefghijklmnopq', 'opq Next paragraph here']);
  });

  it('adds no overlap when the overlap rounds down to zero characters', () => {
    expect(
      contents('Abcdefghijklmnopqrst\n\nNext paragraph here', 21, 0.04),
    ).toEqual(['Abcdefghijklmnopqrst', 'Next paragraph here']);
  });

  it('merges small consecutive paragraphs while they fit', () => {
    expect(contents('Short one.\n\nShort two.\n\nShort three.', 25, 0)).toEqual(
      ['Short one.\n\nShort two.', 'Short three.'],
    );
  });

  it('merges a paragraph that fits exactly, counting the separator as one character', () => {
    // 10 + 10 + 1 = 21 fits a target of 21; the joined text itself is 22 characters.
    expect(contents('Short one.\n\nShort two.', 21, 0)).toEqual([
      'Short one.\n\nShort two.',
    ]);
    expect(contents('Short one.\n\nShort two.', 20, 0)).toEqual([
      'Short one.',
      'Short two.',
    ]);
  });

  it('numbers chunks from zero and passes the metadata through', () => {
    const chunks = chunkText('Short one.\n\nShort two.', {
      targetSize: 10,
      overlapPercent: 0,
      metadata: { doc: 'PR-QA-07' },
    });
    expect(chunks).toEqual([
      { content: 'Short one.', index: 0, metadata: { doc: 'PR-QA-07' } },
      { content: 'Short two.', index: 1, metadata: { doc: 'PR-QA-07' } },
    ]);
  });

  it('returns nothing for empty or blank text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText(' \n\n ')).toEqual([]);
  });
});
