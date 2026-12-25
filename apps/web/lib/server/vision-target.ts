import { type DeploymentMode, type LlmConfigRow } from '@kit/llm/client';
import { assertAllowedLocalLlmUrl } from '@kit/llm/url-allowlist';

type Env = Record<string, string | undefined>;

const DEFAULT_VISION_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_VISION_MODEL = 'gpt-4o-mini';
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

/** Where an attached image is sent for text extraction and description. */
export interface VisionTarget {
  url: string;
  model: string;
  apiKey?: string;
}

/**
 * Chooses the vision model for a chat attachment.
 *   - cloud mode with VISION_API_KEY: an OpenAI-compatible endpoint
 *     (VISION_BASE_URL, VISION_MODEL).
 *   - local mode with VISION_LOCAL_MODEL: that model on the local Ollama
 *     server, through its OpenAI-compatible API. The URL comes from the stored
 *     config (or OLLAMA_BASE_URL) and must pass the same allow-list as the chat
 *     model, so an image is never sent to another host.
 *   - otherwise null: no vision model is configured.
 */
export function resolveVisionTarget(
  mode: DeploymentMode,
  config: LlmConfigRow | null,
  env: Env,
): VisionTarget | null {
  if (mode === 'cloud') {
    const apiKey = env.VISION_API_KEY;
    if (!apiKey) return null;
    const base = (env.VISION_BASE_URL || DEFAULT_VISION_BASE_URL).replace(
      /\/+$/,
      '',
    );
    return {
      url: `${base}/chat/completions`,
      model: env.VISION_MODEL || DEFAULT_VISION_MODEL,
      apiKey,
    };
  }
  const model = env.VISION_LOCAL_MODEL;
  if (!model) return null;
  const origin = assertAllowedLocalLlmUrl(
    config?.local_url || env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_URL,
  );
  return { url: `${origin}/v1/chat/completions`, model };
}
