import { z } from 'zod';

/** Accepted LLM configuration. There is deliberately no key field: keys live in the server environment. */
export const llmConfigSchema = z.object({
  deployment_mode: z.enum(['local', 'cloud']),
  local_model: z.string().trim().min(1).max(200),
  local_url: z.string().trim().min(1),
  cloud_model: z.string().trim().min(1).max(200),
  cloud_provider: z.enum(['openai', 'openai_compatible', 'anthropic']),
  cloud_base_url: z.string().trim().url().nullable().optional(),
});

export type LlmConfigInput = z.infer<typeof llmConfigSchema>;