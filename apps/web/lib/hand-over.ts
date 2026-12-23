import { documentCode } from './document-code';

/**
 * Company document ids ("PR-DOC-01", "WI-ASM-021", "QM-001") that a quoted
 * passage hands a requirement over to, other than the checked document itself.
 * A partial or missing finding whose evidence names one is a pointer to check
 * that document, not necessarily a gap.
 */
const DOCUMENT_ID = /\b(?:PR|WI|QM|SQM|CP)-(?:[A-Z]{2,4}-)?\d{2,3}\b/g;

export function handOverTargets(quote: string, fileName: string): string[] {
  // The checked document's own code, read the way the page reads it, so
  // "PR-QA-08_calibration.md" and "PR-QA-08 rev C.pdf" both name PR-QA-08.
  const own = documentCode(fileName);
  const ids = new Set<string>();
  for (const [id] of quote.matchAll(DOCUMENT_ID))
    if (id.toUpperCase() !== own) ids.add(id);
  return [...ids];
}

/**
 * A partial or missing finding whose evidence hands the point to another
 * company document is shown as referred: the gaps become points to confirm
 * in that document, not findings against this one.
 */
export function referral(
  finding: { status: string; quote: string | null; explanation: string },
  fileName: string,
): { targets: string[]; explanation: string } | null {
  if (finding.status !== 'partial' && finding.status !== 'missing') return null;
  const targets = finding.quote ? handOverTargets(finding.quote, fileName) : [];
  if (targets.length === 0) return null;
  // The gaps are points to confirm elsewhere, so the model's "Missing:"
  // label would contradict the referred status: a leading one goes, a later
  // one says what this document itself does not state.
  const points = finding.explanation
    .replace(/^\s*Missing:\s*/i, '')
    .replace(/\s*\bMissing:\s*/gi, ' Not stated in this document: ');
  return {
    targets,
    explanation: `To confirm in ${targets.join(' and ')}: ${points}`,
  };
}
