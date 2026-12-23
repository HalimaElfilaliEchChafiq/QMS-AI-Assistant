/**
 * Presentation helpers for continuous-improvement insights. Record labels are
 * written by @kit/quality/insights (buildEvidence): "8D-2026-017",
 * "Action: <title>" and "PFMEA <process>, <step>".
 */
import { PLANT_TIME_ZONE, todayIso } from '~/components/quality/format';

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

const KIND_NOUN: Record<RecordKind, [string, string]> = {
  '8D': ['8D report', '8D reports'],
  PFMEA: ['PFMEA row', 'PFMEA rows'],
  Action: ['open action', 'open actions'],
};

const NUMBER_WORDS = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
];

/**
 * A count in running text: small numbers as words, so "1 8D report" does not
 * read as "18D report".
 */
export function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** A sentence that may start with a count word, with its first letter capitalised. */
export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The supporting records counted by kind ("1 8D report and 1 PFMEA row"), so
 * one occurrence and the PFMEA row that anticipated it do not read as two events.
 */
export function describeRecords(labels: readonly string[]): string {
  const counts = new Map<RecordKind | null, number>();
  for (const label of labels) {
    const kind = parseRecordLabel(label).kind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const kind of ['8D', 'PFMEA', 'Action'] as const) {
    const n = counts.get(kind) ?? 0;
    if (n > 0)
      parts.push(`${countWord(n)} ${KIND_NOUN[kind][n === 1 ? 0 : 1]}`);
  }
  const other = counts.get(null) ?? 0;
  if (other > 0)
    parts.push(`${countWord(other)} other record${other === 1 ? '' : 's'}`);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

export interface StoredRecord {
  label: string;
  /** Set for a PFMEA record saved since report ids were stored. */
  pfmeaId?: string;
  /** Actions the record already planned when the insight was drafted. */
  planned?: string[];
}

function storedList(value: unknown): unknown[] {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) ? list : [];
}

/**
 * The records an insight cites. Older rows stored the list as a JSON string;
 * entries are labels, or `{ label, pfmeaId?, planned? }`.
 */
export function storedRecords(value: unknown): StoredRecord[] {
  return storedList(value).flatMap((v): StoredRecord[] => {
    if (typeof v === 'string') return [{ label: v }];
    if (v && typeof v === 'object' && 'label' in v) {
      const { label, pfmeaId, planned } = v as {
        label: unknown;
        pfmeaId?: unknown;
        planned?: unknown;
      };
      if (typeof label !== 'string') return [];
      const titles = Array.isArray(planned)
        ? planned.filter((t): t is string => typeof t === 'string')
        : [];
      return [
        {
          label,
          ...(typeof pfmeaId === 'string' ? { pfmeaId } : {}),
          ...(titles.length > 0 ? { planned: titles } : {}),
        },
      ];
    }
    return [];
  });
}

/** Most planned actions listed under one insight; the records hold the rest. */
export const MAX_PLANNED_SHOWN = 3;

/**
 * The actions the cited records already plan, each once with the record that
 * plans it, so a reader can weigh the recommendation against them.
 */
export function plannedActions(
  records: readonly StoredRecord[],
): { title: string; label: string }[] {
  // An action already shown among the supporting records is not listed again.
  const seen = new Set<string>(
    records
      .map((r) => parseRecordLabel(r.label))
      .filter((r) => r.kind === 'Action')
      .map((r) => r.text.trim().toLowerCase()),
  );
  const out: { title: string; label: string }[] = [];
  for (const record of records)
    for (const title of record.planned ?? []) {
      const key = title.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title, label: record.label });
    }
  return out;
}

/**
 * Short source of a planned action: the 8D reference, or the PFMEA step
 * ("PFMEA, OP 40 O-ring assembly"); the chip above carries the full label.
 */
export function plannedSource(label: string): string {
  const { kind, text } = parseRecordLabel(label);
  if (kind !== 'PFMEA') return text;
  // "HSG-100 housing line, OP 40 O-ring assembly: O-ring twisted or cut"
  const step = text.split(', ').slice(1).join(', ').split(':')[0]?.trim();
  return step ? `PFMEA, ${step}` : text;
}

/** The labels of the records an insight cites. */
export function linkedRecords(value: unknown): string[] {
  return storedRecords(value).map((r) => r.label);
}

/** Groups items by the plant's calendar day of `created_at`, keeping their order. */
export function groupByDay<T extends { created_at: string | null }>(
  items: readonly T[],
  timeZone: string = PLANT_TIME_ZONE,
): { day: string | null; items: T[] }[] {
  const groups: { day: string | null; items: T[] }[] = [];
  for (const item of items) {
    const day = item.created_at
      ? todayIso(new Date(item.created_at), timeZone)
      : null;
    const last = groups.at(-1);
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

const EIGHT_D_REFERENCE = /\b8D-\d{4}-\d{3}\b/g;

/**
 * The 8D events behind an insight's records: an 8D cited directly, or named by
 * an action or PFMEA row ("lesson from 8D-2026-017"). One event seen through
 * its own action and PFMEA row is a lesson to read across, not a recurring theme.
 */
export function eventsBehind(labels: readonly string[]): string[] {
  const events = new Set<string>();
  for (const label of labels)
    for (const [reference] of label.matchAll(EIGHT_D_REFERENCE))
      events.add(reference);
  return [...events];
}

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

/** "a", "a and b", "a, b and c". */
function listed(parts: readonly string[]): string {
  return parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

function countOf(n: number, noun: string): string {
  return `${countWord(n)} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * What a drafting run found, in words: recurring themes (two or more 8D
 * events) are told apart from lessons that rest on a single 8D and from
 * risks with no 8D behind them yet (see eventsBehind).
 */
export function runVerdict(
  insights: readonly { linked_documents: unknown }[],
  eightDReports: number,
): string {
  if (insights.length === 0)
    return 'No theme was supported by two or more records.';
  const events = insights.map(
    (i) => eventsBehind(linkedRecords(i.linked_documents)).length,
  );
  const lessons = events.filter((n) => n === 1).length;
  const risks = events.filter((n) => n === 0).length;
  const recurring = insights.length - lessons - risks;
  const others = [
    lessons > 0 ? `${countOf(lessons, 'lesson')} to read across` : null,
    risks > 0 ? `${countOf(risks, 'risk')} with no complaint yet` : null,
  ].filter((part): part is string => part !== null);
  if (recurring === 0)
    return `No recurring theme across ${countOf(eightDReports, '8D report')}; ${listed(others)}.`;
  return sentence(
    `${listed([countOf(recurring, 'recurring theme'), ...others])}.`,
  );
}
