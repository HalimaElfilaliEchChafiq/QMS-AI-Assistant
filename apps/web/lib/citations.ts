/**
 * Turn an answer's `[S1]` passage labels into citation segments the chat can
 * render as hover-cards. The labels and their passages come from
 * @kit/llm/prompts (formatContextBlock); a label that names no passage is
 * kept as plain text and reported, never linked to the wrong source.
 */
import { isAbstention } from '@kit/llm/abstention-message';

export type AnswerSegment =
  | { kind: 'text'; text: string }
  | { kind: 'cite'; label: string; index: number };

const CITATION = /\[S(\d{1,3})\]/g;

/**
 * Models often write "the limit [S1] ." or "[S1] [S2]": punctuation right
 * after a citation sits against the chip, and blanks between two chips go.
 */
function pushText(segments: AnswerSegment[], raw: string): void {
  const previous = segments.at(-1);
  const text =
    previous?.kind === 'cite' ? raw.replace(/^\s+(?=[.,;:!?)]|$)/, '') : raw;
  if (text) segments.push({ kind: 'text', text });
}

/** Split one line of answer text into text and citation segments. */
export function splitCitations(
  text: string,
  sourceCount: number,
): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(CITATION)) {
    const n = Number(match[1]);
    if (n < 1 || n > sourceCount) continue;
    const start = match.index ?? 0;
    if (start > last) pushText(segments, text.slice(last, start));
    segments.push({ kind: 'cite', label: `S${n}`, index: n - 1 });
    last = start + match[0].length;
  }
  if (last < text.length) pushText(segments, text.slice(last));
  return segments;
}

/** Zero-based indexes of the sources an answer cites, in order of first citation. */
export function citedSources(answer: string, sourceCount: number): number[] {
  const cited: number[] = [];
  for (const match of answer.matchAll(CITATION)) {
    const index = Number(match[1]) - 1;
    if (index >= 0 && index < sourceCount && !cited.includes(index))
      cited.push(index);
  }
  return cited;
}

/**
 * Remove trailing source dumps some models append after the answer (a JSON
 * block or a "SOURCES" heading): the sources are shown from the retrieval
 * metadata, not from what the model writes.
 */
export function cleanAnswer(content: string): string {
  return content
    .split('```json:sources')[0]!
    .replace(
      /(?:^|\n)[ \t]*(?:\*\*)?(?:DETAILED_)?SOURCES(?:\*\*)?[ \t]*:?\s*(?:```[a-z]*\s*)?(?:\[[\s\S]*)?$/i,
      '',
    )
    .replace(/\*\*\s*$/, '')
    .trim();
}

/**
 * Whether an answer needs the "no passage cited" warning: passages were
 * retrieved, the answer cites none of them, and it is not the refusal
 * sentence (a refusal cites nothing on purpose).
 */
export function lacksCitations(
  answer: string,
  sourceCount: number,
  citedCount: number,
): boolean {
  return sourceCount > 0 && citedCount === 0 && !isAbstention(answer);
}

/**
 * The display order of an answer's sources: the order kept so far, then every
 * source the answer cites for the first time, in order of first citation.
 * While an answer streams, each new fragment extends the order and never
 * reorders it, so a source keeps the number it was given when first cited even
 * if a later fragment changes the text before it (for example a trailing
 * source dump that `cleanAnswer` strips). Returns `previous` itself when
 * nothing new is cited, so callers can detect "no change" by identity.
 */
export function extendCitationOrder(
  previous: readonly number[],
  answer: string,
  sourceCount: number,
): readonly number[] {
  const added = citedSources(answer, sourceCount).filter(
    (i) => !previous.includes(i),
  );
  return added.length === 0 ? previous : [...previous, ...added];
}

/**
 * Renumber an answer's citations S1, S2, ... in order of first citation, and
 * reorder its sources to match: cited passages first in that order, then the
 * rest. The model cites passages by their retrieval rank, so an answer may
 * cite S2, S3, S6 and leave the reader looking for S1; the passage behind
 * each label is unchanged. Pass the order kept during streaming
 * (`extendCitationOrder`) so numbers already shown never change.
 */
export function renumberCitations<S extends { label?: string }>(
  answer: string,
  sources: S[],
  keptOrder: readonly number[] = [],
): { answer: string; sources: S[] } {
  const cited = extendCitationOrder(
    keptOrder.filter((i) => i >= 0 && i < sources.length),
    answer,
    sources.length,
  );
  const order = [
    ...cited,
    ...sources.map((_, i) => i).filter((i) => !cited.includes(i)),
  ];
  const newIndex = new Map(order.map((oldIndex, n) => [oldIndex, n]));
  const renumbered = answer.replace(CITATION, (match, digits: string) => {
    const n = newIndex.get(Number(digits) - 1);
    return n === undefined ? match : `[S${n + 1}]`;
  });
  return {
    answer: renumbered,
    sources: order.map((oldIndex, n) => ({
      ...sources[oldIndex]!,
      label: `S${n + 1}`,
    })),
  };
}
