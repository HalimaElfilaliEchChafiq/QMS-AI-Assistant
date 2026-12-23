/**
 * The company document code an uploaded file is named after
 * ("PR-QA-08-calibration.md" is PR-QA-08), so a check can show the library
 * title of the document instead of the file name.
 */
const LEADING_CODE =
  /^((?:PR|WI|QM|SQM|CP)-(?:[A-Z]{2,4}-)?\d{2,3})(?=[-_. ]|$)/i;

export function documentCode(fileName: string): string | null {
  const match = LEADING_CODE.exec(fileName.trim());
  return match ? match[1]!.toUpperCase() : null;
}
