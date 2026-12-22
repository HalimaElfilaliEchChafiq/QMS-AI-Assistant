/**
 * Clause catalogue for audit planning and document verification.
 *
 * data/requirements.json holds requirement summaries written in our own
 * words; clause numbers and short headings only identify the requirement.
 * IATF 16949 supplements ISO 9001, so an IATF scope includes every ISO
 * clause of the catalogue.
 */
import { z } from 'zod';

import catalogueJson from '../data/requirements.json';

export const StandardSchema = z.enum(['ISO9001', 'IATF16949']);
export type Standard = z.infer<typeof StandardSchema>;

export const STANDARD_LABELS: Record<Standard, string> = {
  ISO9001: 'ISO 9001:2015',
  IATF16949: 'IATF 16949:2016',
};

const CLAUSE_PATTERN = /^\d+(\.\d+)*$/;

export const RequirementSchema = z.object({
  standard: StandardSchema,
  clause: z.string().regex(CLAUSE_PATTERN, 'clause numbers look like 8.5.1.1'),
  title: z.string().min(1),
  summary: z.string().min(1),
  evidenceQuestions: z.array(z.string().min(1)).min(1),
  keywords: z.array(z.string().min(1)).min(1),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const CatalogueSchema = z
  .object({
    version: z.string().min(1),
    clauses: z.array(RequirementSchema).min(1),
  })
  .superRefine((catalogue, ctx) => {
    const seen = new Set<string>();
    for (const r of catalogue.clauses) {
      if (seen.has(r.clause))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `clause ${r.clause} is listed twice`,
        });
      seen.add(r.clause);
    }
  });
export type Catalogue = z.infer<typeof CatalogueSchema>;

/** Orders clause numbers numerically: 7.1.5 < 7.1.5.1.1 < 7.2 < 10.2. */
export function compareClauses(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

export const CATALOGUE: Catalogue = CatalogueSchema.parse(catalogueJson);

const byClause = new Map(CATALOGUE.clauses.map((r) => [r.clause, r]));

export function findRequirement(
  clause: string,
  catalogue: Catalogue = CATALOGUE,
): Requirement | undefined {
  return catalogue === CATALOGUE
    ? byClause.get(clause)
    : catalogue.clauses.find((r) => r.clause === clause);
}

/** Whether a requirement belongs to the scope of an audit against `standard`. */
export function inScope(requirement: Requirement, standard: Standard): boolean {
  return standard === 'IATF16949' || requirement.standard === standard;
}

/** Requirements in scope for a standard, in clause order. */
export function requirementsFor(
  standard: Standard,
  catalogue: Catalogue = CATALOGUE,
): Requirement[] {
  return catalogue.clauses
    .filter((r) => inScope(r, standard))
    .sort((a, b) => compareClauses(a.clause, b.clause));
}
