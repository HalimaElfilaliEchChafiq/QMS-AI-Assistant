/**
 * Server-side loading of a company's own Action Priority table.
 *
 * Set AP_TABLE_PATH to a JSON file with the same format as
 * data/ap-table.aiag-vda-2019.json (sources and notes optional). The file is
 * validated once and cached; an invalid file fails loudly instead of silently
 * falling back, because a wrong AP table is worse than no answer.
 */
import { readFileSync } from 'node:fs';

import {
  type ApTable,
  DEFAULT_AP_TABLE,
  InvalidApTableError,
  compileApTable,
} from './action-priority';

let cached: { path: string | undefined; table: ApTable } | null = null;

export function loadApTableFromFile(path: string): ApTable {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new InvalidApTableError(
      `could not read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return compileApTable(json);
}

/** The table configured for this deployment (AP_TABLE_PATH), or the default. */
export function getConfiguredApTable(
  env: Record<string, string | undefined> = process.env,
): ApTable {
  const path = env.AP_TABLE_PATH || undefined;
  if (cached && cached.path === path) return cached.table;
  const table = path ? loadApTableFromFile(path) : DEFAULT_AP_TABLE;
  cached = { path, table };
  return table;
}

/** For tests. */
export function resetApTableCache(): void {
  cached = null;
}
