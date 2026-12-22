/**
 * Gold question set: schema, loader and consistency checks against the corpus.
 *
 * kinds:
 * - answerable: a low/medium-clearance question with evidence in the corpus;
 * - restricted: the evidence lives in a high-criticality document, so a
 *   low-clearance user must get nothing from it;
 * - unanswerable: nothing in the corpus answers it (used for abstention).
 *
 * categories (what makes the question hard; reported separately):
 * - direct: worded close to the document;
 * - paraphrase: worded without the document's key terms;
 * - multi-doc: needs passages from two documents (match: 'all');
 * - near-duplicate: the answer is one of two look-alike clauses (an ISO 9001
 *   clause and its IATF 16949 supplement), and the other is a distractor.
 *
 * match: 'any' (default) counts a question as found when one evidence passage
 * is retrieved; 'all' only when every evidence passage is.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { CRITICALITY_ORDER, type CorpusDocument } from './corpus';

export const GOLD_PATH = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../gold/questions.json',
);

export const GOLD_CATEGORIES = [
  'direct',
  'paraphrase',
  'multi-doc',
  'near-duplicate',
] as const;
export type GoldCategory = (typeof GOLD_CATEGORIES)[number];

const evidenceSchema = z.object({
  doc: z.string().min(1),
  text: z.string().min(1),
});

const questionSchema = z
  .object({
    id: z.string().regex(/^Q\d{3}$/),
    kind: z.enum(['answerable', 'restricted', 'unanswerable']),
    minClearance: z.enum(CRITICALITY_ORDER),
    category: z.enum(GOLD_CATEGORIES).default('direct'),
    match: z.enum(['any', 'all']).default('any'),
    question: z.string().min(5),
    evidence: z.array(evidenceSchema),
  })
  .refine(
    (q) =>
      q.kind === 'unanswerable'
        ? q.evidence.length === 0
        : q.evidence.length > 0,
    {
      message:
        'answerable and restricted questions need evidence; unanswerable questions must have none',
    },
  )
  .refine(
    (q) => q.match === 'any' || new Set(q.evidence.map((e) => e.doc)).size >= 2,
    {
      message: "match 'all' needs evidence from at least two documents",
    },
  )
  .refine((q) => (q.category === 'multi-doc') === (q.match === 'all'), {
    message: "multi-doc questions, and only they, use match 'all'",
  });

const goldSchema = z.object({
  version: z.number().int().positive(),
  description: z.string(),
  questions: z.array(questionSchema).min(1),
});

export type GoldQuestion = z.infer<typeof questionSchema>;
export type GoldSet = z.infer<typeof goldSchema>;

export function parseGoldSet(raw: unknown): GoldSet {
  const gold = goldSchema.parse(raw);
  const ids = new Set<string>();
  for (const q of gold.questions) {
    if (ids.has(q.id)) throw new Error(`Duplicate gold question id ${q.id}`);
    ids.add(q.id);
  }
  return gold;
}

export function loadGoldSet(path: string = GOLD_PATH): GoldSet {
  return parseGoldSet(JSON.parse(readFileSync(path, 'utf8')));
}

/** Collapses whitespace and case so evidence matching ignores line wrapping. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Problems that make the gold set inconsistent with the corpus: unknown
 * documents, evidence text not found verbatim, a minClearance lower than the
 * evidence document's criticality, or a restricted question whose evidence
 * is readable at low clearance. An empty list means the set is consistent.
 */
export function goldSetProblems(
  gold: GoldSet,
  corpus: CorpusDocument[],
): string[] {
  const byId = new Map(corpus.map((d) => [d.id, d]));
  const problems: string[] = [];
  for (const q of gold.questions) {
    for (const ev of q.evidence) {
      const doc = byId.get(ev.doc);
      if (!doc) {
        problems.push(`${q.id}: unknown document ${ev.doc}`);
        continue;
      }
      if (!normalizeText(doc.body).includes(normalizeText(ev.text)))
        problems.push(`${q.id}: evidence not found in ${ev.doc}`);
      if (
        CRITICALITY_ORDER.indexOf(doc.criticality) >
        CRITICALITY_ORDER.indexOf(q.minClearance)
      ) {
        problems.push(
          `${q.id}: minClearance ${q.minClearance} is below ${ev.doc} (${doc.criticality})`,
        );
      }
      if (q.kind === 'restricted' && doc.criticality === 'low')
        problems.push(
          `${q.id}: restricted question cites low document ${ev.doc}`,
        );
    }
  }
  return problems;
}
