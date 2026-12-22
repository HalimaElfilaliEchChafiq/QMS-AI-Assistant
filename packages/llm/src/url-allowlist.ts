/**
 * Allow-list for the admin-configurable local LLM URL (finding A.1b.13).
 * The "test connection" route issues a server-side request to this URL, so
 * anything other than a known Ollama host would be a server-side request
 * forgery vector. Mirrors the CHECK constraint llm_config_local_url_allowed.
 */
export const ALLOWED_LOCAL_LLM_HOSTS: readonly string[] = [
  'localhost',
  '127.0.0.1',
  'ollama',
  'host.docker.internal',
];

/** Ollama's port. Other ports on an allowed host are refused: they would expose other local services. */
export const ALLOWED_LOCAL_LLM_PORTS: readonly number[] = [11434];

export class DisallowedUrlError extends Error {
  constructor(url: string, reason: string) {
    super(`Local LLM URL "${url}" is not allowed: ${reason}`);
    this.name = 'DisallowedUrlError';
  }
}

/** Returns the normalised origin, or throws DisallowedUrlError. */
export function assertAllowedLocalLlmUrl(
  raw: string,
  allowedHosts: readonly string[] = ALLOWED_LOCAL_LLM_HOSTS,
  allowedPorts: readonly number[] = ALLOWED_LOCAL_LLM_PORTS,
): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DisallowedUrlError(raw, 'not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new DisallowedUrlError(raw, 'only http and https are allowed');
  }
  if (url.username || url.password) {
    throw new DisallowedUrlError(raw, 'credentials in the URL are not allowed');
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new DisallowedUrlError(
      raw,
      'the URL must be an origin without a path or query',
    );
  }
  if (!allowedHosts.includes(url.hostname.toLowerCase())) {
    throw new DisallowedUrlError(
      raw,
      `host must be one of ${allowedHosts.join(', ')}`,
    );
  }
  const port = url.port
    ? Number(url.port)
    : url.protocol === 'https:'
      ? 443
      : 80;
  if (!allowedPorts.includes(port)) {
    throw new DisallowedUrlError(
      raw,
      `port must be one of ${allowedPorts.join(', ')}`,
    );
  }
  return url.origin;
}
