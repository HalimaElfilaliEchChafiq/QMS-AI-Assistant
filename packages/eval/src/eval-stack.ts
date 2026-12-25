/**
 * The evaluation database: a second local Supabase stack, separate from the
 * one the app and the demo use, so an evaluation never needs the demo seed
 * removed and can never touch it.
 *
 * It is generated from the root project: the same migrations and settings,
 * another project id (so other containers and volumes), every port shifted by
 * EVAL_PORT_OFFSET, and the services an evaluation does not use turned off.
 * The generated folder (.eval-stack/) is not committed; `eval:db start`
 * regenerates it from supabase/ each time, so it always follows the schema.
 */
import { resolve } from 'node:path';

export const EVAL_PROJECT_ID = 'qms-ai-assistant-eval';
export const EVAL_PORT_OFFSET = 1000;
/** Folder (relative to the repository root) given to `supabase --workdir`. */
export const EVAL_WORKDIR_NAME = '.eval-stack';
/** API port of the root project (supabase/config.toml), the app and demo stack. */
export const APP_API_PORT = 54321;
export const EVAL_API_PORT = APP_API_PORT + EVAL_PORT_OFFSET;

/** Config sections an evaluation does not use; they are disabled in the eval stack. */
export const DISABLED_SECTIONS = [
  'studio',
  'inbucket',
  'analytics',
  'realtime',
  'edge_runtime',
] as const;

const PORT_KEY =
  /^(\s*(?:port|shadow_port|inspector_port)\s*=\s*)(\d+)(\s*(?:#.*)?)$/;
const PROJECT_ID = /^(\s*project_id\s*=\s*)"[^"]*"/;
const SECTION = /^\s*\[([^\]]+)\]\s*$/;
const ENABLED = /^(\s*enabled\s*=\s*)(true|false)/;

export class EvalStackConfigError extends Error {}

/**
 * Turns the root supabase/config.toml into the eval stack's config. Line
 * based on purpose: the file is the CLI's own commented template, and keeping
 * every other line unchanged keeps the two stacks' settings identical.
 */
export function toEvalConfig(rootConfig: string): string {
  let section = '';
  let sawProjectId = false;
  const disabled = new Set<string>(DISABLED_SECTIONS);
  const seenDisabled = new Set<string>();
  const lines = rootConfig.split(/\r?\n/).map((line) => {
    const header = SECTION.exec(line);
    if (header) {
      section = header[1]!.trim();
      return line;
    }
    if (PROJECT_ID.test(line)) {
      sawProjectId = true;
      return line.replace(PROJECT_ID, `$1"${EVAL_PROJECT_ID}"`);
    }
    const port = PORT_KEY.exec(line);
    if (port)
      return `${port[1]}${Number(port[2]) + EVAL_PORT_OFFSET}${port[3]}`;
    if (disabled.has(section) && ENABLED.test(line)) {
      seenDisabled.add(section);
      return line.replace(ENABLED, '$1false');
    }
    return line;
  });
  if (!sawProjectId)
    throw new EvalStackConfigError(
      'supabase/config.toml has no project_id line.',
    );
  const missing = DISABLED_SECTIONS.filter((s) => !seenDisabled.has(s));
  if (missing.length)
    throw new EvalStackConfigError(
      `supabase/config.toml has no "enabled" key in [${missing.join('], [')}].`,
    );
  return lines.join('\n');
}

export function evalWorkdir(repoRoot: string): string {
  return resolve(repoRoot, EVAL_WORKDIR_NAME);
}

/** True when `url` points at the local app and demo stack rather than the eval stack. */
export function isAppStackUrl(url: string): boolean {
  const parsed = new URL(url);
  return Number(parsed.port) === APP_API_PORT;
}

/** True when `url` points at the local eval stack. */
export function isEvalStackUrl(url: string): boolean {
  return Number(new URL(url).port) === EVAL_API_PORT;
}
