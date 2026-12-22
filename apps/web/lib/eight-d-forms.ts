import { z } from 'zod';

import { type EightDReport, isoDate } from '@kit/quality/eight-d';

/** Fields needed to open an 8D report; shared by the form and the API route. */
export const newEightDSchema = z.object({
  reference: z
    .string()
    .trim()
    .min(3, 'The reference needs at least 3 characters.')
    .max(40)
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9-]*$/,
      'Use letters, digits and dashes, for example 8D-2026-020.',
    ),
  /** The customer's own complaint number; the 8D reference is used when it is left empty. */
  complaintRef: z
    .string()
    .trim()
    .max(40)
    .regex(
      /^([A-Za-z0-9][A-Za-z0-9-]*)?$/,
      'Use letters, digits and dashes, for example NWM-QN-45120.',
    )
    .optional()
    .transform((v) => (v ? v : undefined)),
  title: z
    .string()
    .trim()
    .min(3, 'Describe the complaint in a few words.')
    .max(200),
  customer: z.string().trim().min(1, 'Name the customer.').max(120),
  part: z.string().trim().min(1, 'Name the part.').max(120),
  receivedOn: isoDate,
});

export type NewEightD = z.infer<typeof newEightDSchema>;

/**
 * Removes a D5 action and keeps D6 aligned: D6 records point at D5 actions by
 * index, so the record of the removed action is dropped and later ones shift
 * down by one.
 */
export function removeD5Action(
  report: EightDReport,
  index: number,
): EightDReport {
  return {
    ...report,
    d5Actions: report.d5Actions.filter((_, i) => i !== index),
    d6Implementation: report.d6Implementation
      .filter((r) => r.actionIndex !== index)
      .map((r) =>
        r.actionIndex > index ? { ...r, actionIndex: r.actionIndex - 1 } : r,
      ),
  };
}

/** D6 records whose action no longer exists (saved before the fix above). */
export function orphanImplementations(
  report: EightDReport,
): EightDReport['d6Implementation'] {
  return report.d6Implementation.filter(
    (r) => r.actionIndex >= report.d5Actions.length,
  );
}

const blank = (...values: string[]) => values.every((v) => v.trim() === '');

/**
 * Drops rows the user added but never filled in (team members and containment
 * actions with every text field empty), so an untouched "Add" does not block
 * the save. D5 actions are kept: D6 refers to them by index.
 */
export function pruneBlankRows(report: EightDReport): EightDReport {
  return {
    ...report,
    d1Team: {
      ...report.d1Team,
      members: report.d1Team.members.filter((m) => !blank(m.name, m.role)),
    },
    d3Containment: report.d3Containment.filter(
      (a) => !blank(a.action, a.owner),
    ),
  };
}

const SECTION_LABELS: Record<string, string> = {
  complaint: 'Complaint',
  d1Team: 'D1 Team',
  d2Problem: 'D2 Problem description',
  d3Containment: 'D3 Containment',
  d4RootCause: 'D4 Root cause',
  d5Actions: 'D5 Corrective actions',
  d6Implementation: 'D6 Implementation',
  d7Prevention: 'D7 Prevent recurrence',
  d8Closure: 'D8 Closure',
};

/** "effectivenessCheck" -> "effectiveness check". */
function words(field: string): string {
  return field.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

/**
 * A schema issue path in the words of the form: "d5Actions.0.action" becomes
 * "D5 Corrective actions, row 1, action". Unknown sections keep their key.
 */
export function issueLabel(path: string): string {
  const [section, ...rest] = path.split('.').filter(Boolean);
  if (!section) return 'Report';
  const parts = [SECTION_LABELS[section] ?? words(section)];
  for (const part of rest)
    parts.push(/^\d+$/.test(part) ? `row ${Number(part) + 1}` : words(part));
  return parts.join(', ');
}
