export const NETWORK_ERROR =
  'The server could not be reached. Check your connection and try again.';

export type SendResult<T> =
  | { ok: true; body: T }
  | { ok: false; error: string };

/**
 * Sends a JSON request and never rejects: a network failure or an error status
 * comes back as a message the form can show, so no promise rejection escapes
 * into the browser console.
 */
export async function sendJson<T>(
  url: string,
  method: 'POST' | 'PUT',
  payload: unknown,
  fallbackError: string,
): Promise<SendResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok)
    return {
      ok: false,
      error:
        typeof body.error === 'string' && body.error
          ? body.error
          : fallbackError,
    };
  return { ok: true, body };
}
