/**
 * Company document ids ("PR-DOC-01", "WI-ASM-021", "QM-001") that a quoted
 * passage hands a requirement over to, other than the checked document itself.
 * A partial or missing finding whose evidence names one is a pointer to check
 * that document, not necessarily a gap.
 */
const DOCUMENT_ID = /\b(?:PR|WI|QM|SQM|CP)-(?:[A-Z]{2,4}-)?\d{2,3}\b/g;

export function handOverTargets(quote: string, fileName: string): string[] {
  const own = fileName.toUpperCase();
  const ids = new Set<string>();
  for (const [id] of quote.matchAll(DOCUMENT_ID))
    if (!own.startsWith(`${id}-`) && !own.startsWith(`${id}.`)) ids.add(id);
  return [...ids];
}
