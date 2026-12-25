import { type GoldSet } from './gold';

/** Every fourth question plus every unanswerable one: the CI subset. */
export const CI_SUBSET_STRIDE = 4;

/** Questions in the smoke subset: the first ones of the CI subset. */
export const SMOKE_SUBSET_SIZE = 10;

/**
 * Ids of a subset, or undefined for the full set. "ci" is the CI subset;
 * "smoke" is its first SMOKE_SUBSET_SIZE questions, used to confirm that a
 * change which touched an evaluation's code left its saved numbers unchanged.
 */
export function subsetIds(
  gold: GoldSet,
  subset: string | undefined,
): Set<string> | undefined {
  if (subset === undefined) return undefined;
  if (subset !== 'ci' && subset !== 'smoke')
    throw new Error('--subset accepts only "ci" or "smoke".');
  const ci = gold.questions
    .filter((q, i) => q.kind === 'unanswerable' || i % CI_SUBSET_STRIDE === 0)
    .map((q) => q.id);
  return new Set(subset === 'ci' ? ci : ci.slice(0, SMOKE_SUBSET_SIZE));
}
