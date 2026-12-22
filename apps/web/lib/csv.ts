/**
 * CSV for spreadsheet users (RFC 4180): comma-separated, CRLF line ends,
 * fields quoted when they contain a comma, quote or line break, and a byte
 * order mark so Excel reads the file as UTF-8.
 *
 * A cell that starts with =, +, -, @, a tab or a carriage return is prefixed
 * with an apostrophe, so a value typed by a user (a chat question, say) can
 * never run as a formula when the file is opened (OWASP "CSV injection").
 */

const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
const BOM = '\uFEFF';

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(
  header: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
