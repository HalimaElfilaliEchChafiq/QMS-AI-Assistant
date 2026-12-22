/**
 * Command palette matching: an item matches when every word typed appears in
 * it, in any order, ignoring case. Fuzzy letter matching is avoided on
 * purpose: "leak" must not match "labelling".
 */
export function paletteMatch(value: string, search: string): number {
  const haystack = value.toLowerCase();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((w) => haystack.includes(w)) ? 1 : 0;
}
