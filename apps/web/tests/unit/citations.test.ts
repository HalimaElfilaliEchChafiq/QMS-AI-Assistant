import { describe, expect, it } from 'vitest';

import { ABSTENTION_MESSAGE } from '@kit/llm/abstention-message';

import {
  citedSources,
  cleanAnswer,
  extendCitationOrder,
  lacksCitations,
  renumberCitations,
  splitCitations,
} from '../../lib/citations';

describe('splitCitations', () => {
  it('turns known labels into citations and keeps the text around them', () => {
    expect(splitCitations('Use 3 appraisers [S1][S3]. Done.', 3)).toEqual([
      { kind: 'text', text: 'Use 3 appraisers ' },
      { kind: 'cite', label: 'S1', index: 0 },
      { kind: 'cite', label: 'S3', index: 2 },
      { kind: 'text', text: '. Done.' },
    ]);
  });

  it('leaves labels that name no passage as plain text', () => {
    expect(splitCitations('Claim [S9] and [S0].', 2)).toEqual([
      { kind: 'text', text: 'Claim [S9] and [S0].' },
    ]);
  });

  it('pulls punctuation against a citation and drops blanks between citations', () => {
    expect(
      splitCitations('Weekly [S1] [S2] . Then daily [S1], always.', 2),
    ).toEqual([
      { kind: 'text', text: 'Weekly ' },
      { kind: 'cite', label: 'S1', index: 0 },
      { kind: 'cite', label: 'S2', index: 1 },
      { kind: 'text', text: '. Then daily ' },
      { kind: 'cite', label: 'S1', index: 0 },
      { kind: 'text', text: ', always.' },
    ]);
  });

  it('keeps the space before words that follow a citation', () => {
    expect(splitCitations('Weekly [S1] then daily.', 1)).toEqual([
      { kind: 'text', text: 'Weekly ' },
      { kind: 'cite', label: 'S1', index: 0 },
      { kind: 'text', text: ' then daily.' },
    ]);
  });

  it('returns no segment for empty text and a single segment without labels', () => {
    expect(splitCitations('', 2)).toEqual([]);
    expect(splitCitations('No citation here.', 2)).toEqual([
      { kind: 'text', text: 'No citation here.' },
    ]);
  });
});

describe('citedSources', () => {
  it('lists each valid source once, in order of first citation', () => {
    expect(citedSources('A [S2]. B [S1][S2]. C [S7].', 3)).toEqual([1, 0]);
  });
});

describe('cleanAnswer', () => {
  it('drops a trailing JSON source block and a SOURCES heading', () => {
    expect(cleanAnswer('Answer [S1].\n```json:sources\n[{"a":1}]\n```')).toBe(
      'Answer [S1].',
    );
    expect(cleanAnswer('Answer [S1].\n\n**SOURCES**\n[{"title":"x"}]')).toBe(
      'Answer [S1].',
    );
    expect(cleanAnswer('Answer.\nDETAILED_SOURCES: [1]')).toBe('Answer.');
  });

  it('keeps an answer that only mentions sources in passing', () => {
    expect(cleanAnswer('Check the sources of variation [S2].')).toBe(
      'Check the sources of variation [S2].',
    );
    expect(cleanAnswer('It lists the sources [S2]')).toBe(
      'It lists the sources [S2]',
    );
  });
});

describe('lacksCitations', () => {
  it('flags an answer that cites none of the retrieved passages', () => {
    expect(lacksCitations('MSA is done every three years.', 12, 0)).toBe(true);
  });

  it('does not flag the refusal sentence, which cites nothing on purpose', () => {
    expect(lacksCitations(ABSTENTION_MESSAGE, 8, 0)).toBe(false);
  });

  it('does not flag a cited answer or an answer with no retrieved passage', () => {
    expect(lacksCitations('MSA is done every three years [S1].', 12, 1)).toBe(
      false,
    );
    expect(lacksCitations('Hello.', 0, 0)).toBe(false);
  });
});

describe('renumberCitations', () => {
  const sources = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    label: `S${i + 1}`,
  }));

  it('numbers citations in reading order and keeps each label on its passage', () => {
    const result = renumberCitations(
      'First [S3]. Then [S2] and [S3] again.',
      sources,
    );
    expect(result.answer).toBe('First [S1]. Then [S2] and [S1] again.');
    expect(result.sources.map((s) => [s.label, s.id])).toEqual([
      ['S1', 'c'],
      ['S2', 'b'],
      ['S3', 'a'],
      ['S4', 'd'],
    ]);
  });

  it('leaves a label that names no passage as written', () => {
    expect(renumberCitations('Odd [S9] here [S4].', sources).answer).toBe(
      'Odd [S9] here [S1].',
    );
  });

  it('changes nothing when citations are already in order', () => {
    const text = 'One [S1], two [S2].';
    expect(renumberCitations(text, sources).answer).toBe(text);
    expect(renumberCitations(text, sources).sources.map((s) => s.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });
});

describe('citation numbers while an answer streams', () => {
  const sources = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({
    id,
    label: `S${i + 1}`,
  }));
  const label = (answer: string, sourceId: string, kept: readonly number[]) =>
    renumberCitations(answer, sources, kept).sources.find(
      (s) => s.id === sourceId,
    )?.label;

  /** Feed the answer in fragments of every size, as the chat stream does. */
  function stream(full: string, size: number) {
    let kept: readonly number[] = [];
    const shown = new Map<string, string>();
    for (let end = size; end < full.length + size; end += size) {
      const prefix = cleanAnswer(full.slice(0, end));
      kept = extendCitationOrder(kept, prefix, sources.length);
      for (const i of kept) {
        const id = sources[i]!.id;
        const now = label(prefix, id, kept);
        const before = shown.get(id);
        if (before) expect(now, `${id} after ${end} chars`).toBe(before);
        shown.set(id, now!);
      }
    }
    return { kept, shown };
  }

  it('gives each source its number on first citation and keeps it', () => {
    const full =
      'Calibrate yearly [S4]. Record results [S2][S4]. Escalate to [S5] and [S2].';
    for (const size of [1, 2, 3, 5, 8, 13]) {
      const { shown } = stream(full, size);
      expect(Object.fromEntries(shown)).toEqual({ d: 'S1', b: 'S2', e: 'S3' });
    }
  });

  it('keeps numbers already shown even if the text before them changes', () => {
    // Shown so far: "b" as S1 and "c" as S2.
    const shown = 'Limit is 10 % [S2]. Gauges in [S3].';
    const kept = extendCitationOrder([], shown, sources.length);
    // A later version of the text cites "a" before them; without the kept
    // order [S1] would become S1 and push "b" and "c" to S2 and S3.
    const later = 'See [S1]. Limit is 10 % [S2]. Gauges in [S3].';
    const next = extendCitationOrder(kept, later, sources.length);
    expect(renumberCitations(later, sources, next).answer).toBe(
      'See [S3]. Limit is 10 % [S1]. Gauges in [S2].',
    );
  });

  it('does not number a citation inside a source dump that is stripped', () => {
    const prefix = cleanAnswer(
      'Limit is 10 % [S2].\nSources: [S3] explains it',
    );
    expect(extendCitationOrder([], prefix, sources.length)).toEqual([1]);
  });

  it('returns the same order object when nothing new is cited', () => {
    const kept = extendCitationOrder([], 'One [S2].', sources.length);
    expect(extendCitationOrder(kept, 'One [S2]. Two', sources.length)).toBe(
      kept,
    );
  });

  it('ignores kept indexes that no longer name a source', () => {
    expect(renumberCitations('A [S1].', sources.slice(0, 2), [4]).answer).toBe(
      'A [S1].',
    );
  });
});
