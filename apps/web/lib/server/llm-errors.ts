import 'server-only';

import { NextResponse } from 'next/server';

import {
  ProviderConfigError,
  ProviderHttpError,
  ProviderNetworkError,
} from '@kit/llm/providers';
import type { getLogger } from '@kit/shared/logger';

type LoggerInstance = Awaited<ReturnType<typeof getLogger>>;

/**
 * The response for a language-model failure, or null when `error` is not one.
 * The provider's own message names environment variables, endpoints and
 * vendors; it is logged for administrators and never sent to the browser.
 */
export function llmUnavailableResponse(
  error: unknown,
  logger: LoggerInstance,
  context: string,
): NextResponse | null {
  if (error instanceof ProviderConfigError) {
    logger.error({ error: error.message }, `${context}: model not configured`);
    return NextResponse.json(
      {
        error:
          'The language model is not configured on the server. An administrator can check it under Settings.',
      },
      { status: 503 },
    );
  }
  if (error instanceof ProviderNetworkError) {
    logger.warn({ error: error.message }, `${context}: model unreachable`);
    return NextResponse.json(
      { error: 'The language model did not respond. Try again in a moment.' },
      { status: 503 },
    );
  }
  if (error instanceof ProviderHttpError) {
    logger.error(
      { status: error.status, detail: error.detail },
      `${context}: model returned an error`,
    );
    return NextResponse.json(
      {
        error: `The language model returned an error (HTTP ${error.status}). Try again in a moment.`,
      },
      { status: 502 },
    );
  }
  return null;
}
