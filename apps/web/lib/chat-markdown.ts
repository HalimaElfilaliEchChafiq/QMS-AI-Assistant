/**
 * Block structure of an assistant answer: the small Markdown subset the
 * models write (headings, paragraphs, bulleted and numbered lists, code
 * fences). Consecutive list lines become one list, so answers render as real
 * <ul>/<ol> elements; inline formatting and citations are handled per line by
 * the message component.
 */

export interface ListItem {
  text: string;
  /** Nesting level from the leading spaces, two per level. */
  depth: number;
}

export type Block =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { kind: 'code'; text: string }
  | { kind: 'gap' };

const HEADING = /^#{1,4}\s+(.+)$/;
const BULLET = /^(\s*)[-*]\s+(.+)$/;
const NUMBERED = /^(\s*)(\d+)[.)]\s+(.+)$/;
const SPACES_PER_LEVEL = 2;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let code: string[] | null = null;

  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      if (code) {
        blocks.push({ kind: 'code', text: code.join('\n') });
        code = null;
      } else code = [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    if (line.trim() === '') {
      // One gap between blocks, never at the start or twice in a row.
      const last = blocks.at(-1);
      if (last && last.kind !== 'gap') blocks.push({ kind: 'gap' });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', text: heading[1]! });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      const item: ListItem = {
        text: bullet ? bullet[2]! : numbered![3]!,
        depth: Math.floor((bullet ?? numbered)![1]!.length / SPACES_PER_LEVEL),
      };
      // A blank line between items of the same list does not split it, and an
      // indented item joins the open list as a nested item, whatever its marker.
      const last = blocks.at(-1);
      const beforeGap = last?.kind === 'gap' ? blocks.at(-2) : undefined;
      const open =
        last?.kind === 'list'
          ? last
          : beforeGap?.kind === 'list'
            ? beforeGap
            : undefined;
      if (open && (open.ordered === ordered || item.depth > 0)) {
        if (last?.kind === 'gap') blocks.pop();
        open.items.push(item);
      } else {
        blocks.push({
          kind: 'list',
          ordered,
          start: numbered ? Number(numbered[2]) : 1,
          items: [item],
        });
      }
      continue;
    }
    blocks.push({ kind: 'paragraph', text: line });
  }
  // An unclosed fence still shows its content.
  if (code) blocks.push({ kind: 'code', text: code.join('\n') });
  while (blocks.at(-1)?.kind === 'gap') blocks.pop();
  return blocks;
}

export interface ListEntry {
  text: string;
  /** Nested items under this one, in order, with their depth below it (1 = directly under). */
  children: ListItem[];
}

/**
 * Groups nested items under the top-level item they follow, so a nested
 * detail renders inside its parent's <li> and does not advance the numbering
 * of an ordered list ("3. third / - detail / 4. fourth" stays 3, 4). Nested
 * items before any top-level item become top-level entries.
 */
export function nestItems(items: readonly ListItem[]): ListEntry[] {
  const entries: ListEntry[] = [];
  for (const item of items) {
    const parent = entries.at(-1);
    if (item.depth > 0 && parent)
      parent.children.push({ text: item.text, depth: item.depth });
    else entries.push({ text: item.text, children: [] });
  }
  return entries;
}

/** LaTeX symbol commands the models use for tolerances and units. */
const LATEX_SYMBOLS: Record<string, string> = {
  pm: '\u00b1',
  times: '\u00d7',
  le: '\u2264',
  leq: '\u2264',
  ge: '\u2265',
  geq: '\u2265',
  circ: '\u00b0',
  mu: '\u00b5',
};
const LATEX_TEXT = /\\(?:text|mathrm)\{([^{}]*)\}/g;
const LATEX_SYMBOL = /\\([a-z]+)/g;
const LATEX_SPACE = /\\[,;! ]/g;
/** `$...$` holding at least one LaTeX command; plain prices stay untouched. */
const INLINE_MATH = /\$([^$\n]*\\[^$\n]*)\$/g;

function latexToPlain(math: string): string {
  return math
    .replace(LATEX_TEXT, '$1')
    .replace(LATEX_SPACE, ' ')
    .replace(
      LATEX_SYMBOL,
      (whole, name: string) => LATEX_SYMBOLS[name] ?? whole,
    )
    .replace(/\^\{?\u00b0\}?\s*/g, '\u00b0')
    .replace(/[{}]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Small local models sometimes write measurements as inline LaTeX
 * (`$42.000 \\text{ mm}$`). The chat has no math renderer, so the markup is
 * turned into plain text (`42.000 mm`) instead of being shown raw.
 */
export function plainMath(text: string): string {
  return text
    .replace(INLINE_MATH, (_whole, math: string) => latexToPlain(math))
    .replace(LATEX_TEXT, '$1');
}
