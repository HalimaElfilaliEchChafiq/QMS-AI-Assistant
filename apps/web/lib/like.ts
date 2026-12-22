/**
 * Escapes LIKE wildcards (and the escape character) so a search for "100%"
 * finds that text. PostgREST also reads `*` as `%` in a like pattern and has
 * no escape for it, so `*` becomes `_`: it still matches a literal asterisk,
 * and at most one other character in its place.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`).replace(/\*/g, '_');
}
