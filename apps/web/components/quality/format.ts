const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "8 Jan 2027" for an ISO date. */
export function formatDate(iso: string): string {
  return DATE.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
}

/** "Jan 2027" for a YYYY-MM month. */
export function formatMonth(month: string): string {
  return MONTH.format(new Date(`${month}-01T00:00:00Z`));
}

/** "6 d overdue", "due today", "in 11 d". */
export function relativeDue(daysLeft: number): string {
  if (daysLeft < 0) return `${-daysLeft} d overdue`;
  if (daysLeft === 0) return 'due today';
  return `in ${daysLeft} d`;
}

/** Today's date as ISO YYYY-MM-DD (UTC). */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
