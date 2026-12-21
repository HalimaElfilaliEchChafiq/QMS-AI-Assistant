import { z } from 'zod';

/**
 * Accepted LLM configuration. There is deliberately no key and no cloud base
 * URL: both live only in the server environment (LLM_API_KEY, LLM_BASE_URL),
 * so the server key can never be sent to an address typed in the UI.
 */
export const llmConfigSchema = z
  .object({
    deployment_mode: z.enum(['local', 'cloud']),
    local_model: z.string().trim().min(1).max(200),
    local_url: z.string().trim().min(1).max(200),
    cloud_model: z.string().trim().min(1).max(200),
    cloud_provider: z.enum(['openai', 'openai_compatible', 'anthropic']),
  })
  .strict();

export type LlmConfigInput = z.infer<typeof llmConfigSchema>;
