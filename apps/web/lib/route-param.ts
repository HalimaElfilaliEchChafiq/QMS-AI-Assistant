/**
 * Next.js 15 hands dynamic route params to pages still percent-encoded
 * ("HSG-100%20housing%20line"). Decodes one, or returns null for a malformed
 * sequence ("%E0%A4%A"), which the page answers with a 404 instead of a 500.
 */
export function decodeRouteParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
