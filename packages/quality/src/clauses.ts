/**
 * Clause-number ordering with no dependencies, so client pages can sort
 * findings without loading the requirement catalogue.
 */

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
