import { ISHIKAWA_CATEGORIES, type Ishikawa } from '@kit/quality/eight-d';

/** Characters per line and lines per cause label in the Ishikawa diagram. */
const CHARS_PER_LINE = 34;
const MAX_LINES = 2;
const ELLIPSIS = '...';

/**
 * Greedy word wrap of a cause label into at most `maxLines` lines of
 * `perLine` characters. A word longer than a line is cut; text that does not
 * fit ends with an ellipsis. The full text stays in the label's title.
 */
export function wrapCause(
  text: string,
  perLine = CHARS_PER_LINE,
  maxLines = MAX_LINES,
): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const piece =
      word.length > perLine
        ? `${word.slice(0, perLine - ELLIPSIS.length)}${ELLIPSIS}`
        : word;
    const next = current ? `${current} ${piece}` : piece;
    if (next.length <= perLine) {
      current = next;
      continue;
    }
    lines.push(current);
    current = piece;
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;

  const kept = lines.slice(0, maxLines);
  // Drop whole words from the last line until the ellipsis fits; cut only a single long word.
  let last = kept[maxLines - 1]!;
  while (last.length + ELLIPSIS.length > perLine && last.includes(' '))
    last = last.slice(0, last.lastIndexOf(' '));
  if (last.length + ELLIPSIS.length > perLine)
    last = last.slice(0, perLine - ELLIPSIS.length);
  kept[maxLines - 1] = `${last.replace(/\.{3}$/, '')}${ELLIPSIS}`;
  return kept;
}

/** Vertical reach of an Ishikawa bone: enough for its causes, within these bounds. */
const MIN_BONE_RISE = 100;
const MAX_BONE_RISE = 230;
const BONE_RISE_BASE = 50;
const BONE_RISE_PER_CAUSE = 45;

/** The bone height, in diagram units, that fits the longest list of causes. */
export function boneRise(data: Ishikawa): number {
  const most = Math.max(
    0,
    ...ISHIKAWA_CATEGORIES.map((c) => data.causes[c].length),
  );
  return Math.min(
    MAX_BONE_RISE,
    Math.max(MIN_BONE_RISE, BONE_RISE_BASE + most * BONE_RISE_PER_CAUSE),
  );
}

/** "(ruled out: reason)" marks a cause that was checked and excluded. */
const RULED_OUT = /\(ruled out\b/i;
/** "(root cause ...)" marks a verified root cause, where a 5-Why chain ends. */
const ROOT_CAUSE = /\(root cause\b/i;

/** How the diagram sets a cause: ruled out (italic), verified root cause (bold) or neither. */
export function causeMark(cause: string): 'ruled-out' | 'root' | null {
  if (RULED_OUT.test(cause)) return 'ruled-out';
  if (ROOT_CAUSE.test(cause)) return 'root';
  return null;
}
