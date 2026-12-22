import { type GoldSet } from './gold';

/** Every fourth question plus every unanswerable one: the CI subset. */
export const CI_SUBSET_STRIDE = 4;

/** Ids of the CI subset, or undefined for the full set. */
export function subsetIds(
  gold: GoldSet,
  subset: string | undefined,
): Set<string> | undefined {
  if (subset === undefined) return undefined;
  if (subset !== 'ci') throw new Error('--subset accepts only "ci".');
  return new Set(
    gold.questions
      .filter((q, i) => q.kind === 'unanswerable' || i % CI_SUBSET_STRIDE === 0)
      .map((q) => q.id),
  );
}
