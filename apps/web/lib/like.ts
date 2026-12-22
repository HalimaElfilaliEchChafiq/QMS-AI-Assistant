/** Escapes LIKE wildcards (and the escape character) so a search for "100%" finds that text. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
