/**
 * Server-side loading of the abstention model.
 *
 * The default is data/abstention-model.json, fitted on the demo gold set by
 * `pnpm --filter @kit/eval eval:abstention`. A deployment can point
 * ABSTENTION_MODEL_PATH at its own fitted model (same format). An invalid
 * file fails loudly: answering on a broken calibration is worse than failing.
 */
import { readFileSync } from 'node:fs';

import defaultModelJson from '../data/abstention-model.json';
import { type AbstentionModel, abstentionModelSchema } from './abstention';

export class InvalidAbstentionModelError extends Error {
  constructor(message: string) {
    super(`Invalid abstention model: ${message}`);
    this.name = 'InvalidAbstentionModelError';
  }
}

export function parseAbstentionModel(json: unknown): AbstentionModel {
  const parsed = abstentionModelSchema.safeParse(json);
  if (!parsed.success) throw new InvalidAbstentionModelError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return parsed.data;
}

export const DEFAULT_ABSTENTION_MODEL: AbstentionModel = parseAbstentionModel(defaultModelJson);

let cached: { path: string | undefined; model: AbstentionModel } | null = null;

/** The model configured for this deployment (ABSTENTION_MODEL_PATH), or the default. */
export function getAbstentionModel(env: Record<string, string | undefined> = process.env): AbstentionModel {
  const path = env.ABSTENTION_MODEL_PATH || undefined;
  if (cached && cached.path === path) return cached.model;
  let model = DEFAULT_ABSTENTION_MODEL;
  if (path) {
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new InvalidAbstentionModelError(`could not read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    model = parseAbstentionModel(json);
  }
  cached = { path, model };
  return model;
}

/** For tests. */
export function resetAbstentionModelCache(): void {
  cached = null;
}
