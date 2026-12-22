/**
 * Presentation helpers for continuous-improvement insights. Record labels are
 * written by @kit/quality/insights (buildEvidence): "8D-2026-017",
 * "Action: <title>" and "PFMEA <process>, <step>".
 */

export type RecordKind = '8D' | 'Action' | 'PFMEA';

export interface LinkedRecord {
  kind: RecordKind | null;
  text: string;
}

export function parseRecordLabel(label: string): LinkedRecord {
  if (label.startsWith('Action: '))
    return { kind: 'Action', text: label.slice('Action: '.length) };
  if (label.startsWith('PFMEA '))
    return { kind: 'PFMEA', text: label.slice('PFMEA '.length) };
  if (/^8D[- ]/i.test(label))
    return { kind: '8D', text: label.replace(/^8D /i, '') };
  return { kind: null, text: label };
}

/** Older rows stored the list as a JSON string; newer rows store a JSON array. */
export function linkedRecords(value: unknown): string[] {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list)
    ? list.filter((v): v is string => typeof v === 'string')
    : [];
}

/** Groups items by calendar day of `created_at` (local time), keeping their order. */
export function groupByDay<T extends { created_at: string | null }>(
  items: readonly T[],
): { day: string | null; items: T[] }[] {
  const groups: { day: string | null; items: T[] }[] = [];
  for (const item of items) {
    const d = item.created_at ? new Date(item.created_at) : null;
    const day = d
      ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      : null;
    const last = groups.at(-1);
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

const EIGHT_D_REFERENCE = /\b8D-\d{4}-\d{3}\b/g;

export type TextSegment =
  | { kind: 'text'; text: string }
  | { kind: '8D'; reference: string };

/** Splits free text around 8D references ("8D-2026-017") so each can be linked. */
export function splitEightDReferences(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(EIGHT_D_REFERENCE)) {
    const start = match.index;
    if (start > last)
      segments.push({ kind: 'text', text: text.slice(last, start) });
    segments.push({ kind: '8D', reference: match[0] });
    last = start + match[0].length;
  }
  if (last < text.length)
    segments.push({ kind: 'text', text: text.slice(last) });
  return segments;
}

/** Share of an action's content words a recommendation must repeat to count as the same action. */
const REPEAT_SHARE = 0.6;
const STEM_CHARS = 5;
const MIN_WORD_CHARS = 4;
const FILLER = new Set([
  'with',
  'from',
  'that',
  'this',
  'into',
  'each',
  'every',
]);

function stems(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    if (word.length >= MIN_WORD_CHARS && !FILLER.has(word))
      out.add(word.slice(0, STEM_CHARS));
  return out;
}

/**
 * The title of a cited open action that the recommendation restates (most of
 * the action's words appear in it), or null when the recommendation is new.
 */
export function repeatedAction(
  recommendation: string,
  linked: readonly string[],
): string | null {
  const said = stems(recommendation);
  for (const label of linked) {
    const record = parseRecordLabel(label);
    if (record.kind !== 'Action') continue;
    const words = stems(record.text);
    if (words.size === 0) continue;
    let shared = 0;
    for (const w of words) if (said.has(w)) shared++;
    if (shared / words.size >= REPEAT_SHARE) return record.text;
  }
  return null;
}
