/**
 * One date style for the whole product: "8 Jan 2027", "Jan 2027", "8 Jan 2027, 14:05".
 * Month names are fixed three-letter English abbreviations (never the locale's
 * "Sept"), and dates never depend on the browser's locale.
 */
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const pad = (n: number) => String(n).padStart(2, '0');

/** "8 Jan 2027" for an ISO date (the time part, if any, is ignored). */
export function formatDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number) as [
    number,
    number,
    number,
  ];
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** "Jan 2027" for a YYYY-MM month. */
export function formatMonth(month: string): string {
  const [year, m] = month.split('-').map(Number) as [number, number];
  return `${MONTHS[m - 1]} ${year}`;
}

/** A stored programme title's start month in words: "programme 2026-12" reads "programme starting Dec 2026". */
export function readableProgrammeMonth(text: string): string {
  return text.replace(
    /\bprogramme (\d{4}-(?:0[1-9]|1[0-2]))\b/g,
    (_, month: string) => `programme starting ${formatMonth(month)}`,
  );
}

/** "Jan" for a YYYY-MM month. */
export function formatMonthShort(month: string): string {
  return MONTHS[Number(month.slice(5, 7)) - 1]!;
}

/** "14:05" in the viewer's time zone. */
export function formatTime(value: string | Date): string {
  const d = new Date(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "8 Jan 2027, 14:05" in the viewer's time zone. */
export function formatDateTime(value: string | Date): string {
  const d = new Date(value);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${formatTime(d)}`;
}

/** "6 d overdue", "due today", "in 11 d". */
export function relativeDue(daysLeft: number): string {
  if (daysLeft < 0) return `${-daysLeft} d overdue`;
  if (daysLeft === 0) return 'due today';
  return `in ${daysLeft} d`;
}

/** The plant's time zone (IANA name); "today" and "overdue" follow the plant's calendar, not UTC. */
export const PLANT_TIME_ZONE =
  process.env.NEXT_PUBLIC_PLANT_TIME_ZONE || 'Europe/Berlin';

/** Today's date as ISO YYYY-MM-DD in the plant's time zone. */
export function todayIso(
  now: Date = new Date(),
  timeZone: string = PLANT_TIME_ZONE,
): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The later of two optional ISO timestamps, compared as instants. */
export function laterOf(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/** A stored programme title without the start month it ends with ("... 2026-12"). */
export function programmeName(title: string): string {
  return title.replace(/\s\d{4}-\d{2}$/, '');
}
