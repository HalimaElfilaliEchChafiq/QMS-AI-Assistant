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
