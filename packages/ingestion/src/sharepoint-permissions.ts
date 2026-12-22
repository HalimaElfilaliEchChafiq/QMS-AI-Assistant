/**
 * -------------------------------------------------------
 * SharePoint Permissions → Criticality Mapping
 *
 * Maps SharePoint permission roles to the QMS
 * criticality_level scale (low / medium / high).
 *
 * Default mapping:
 *   - read / viewer            → low
 *   - write / contributor / member → medium
 *   - owner / admin / full control → high
 *
 * The mapping is configurable via the SHAREPOINT_CRITICALITY_MAP
 * environment variable (JSON format, validated; an invalid value is an error).
 * -------------------------------------------------------
 */

import { z } from 'zod';

import type { SharePointPermission } from './sharepoint-connector';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CriticalityLevel = 'low' | 'medium' | 'high';

export interface CriticalityMapConfig {
  /** SharePoint roles that map to LOW criticality */
  low: string[];
  /** SharePoint roles that map to MEDIUM criticality */
  medium: string[];
  /** SharePoint roles that map to HIGH criticality */
  high: string[];
}

// ---------------------------------------------------------------------------
// Default mapping
// ---------------------------------------------------------------------------

export const DEFAULT_CRITICALITY_MAP: CriticalityMapConfig = {
  low: ['read', 'viewer', 'restricted view', 'limited access'],
  medium: ['write', 'contribute', 'contributor', 'member', 'edit'],
  high: ['owner', 'full control', 'admin', 'design', 'manage hierarchy'],
};

/** SHAREPOINT_CRITICALITY_MAP is set but is not a valid mapping. */
export class InvalidCriticalityMapError extends Error {
  constructor(detail: string) {
    super(`SHAREPOINT_CRITICALITY_MAP is invalid: ${detail}`);
    this.name = 'InvalidCriticalityMapError';
  }
}

const roleList = z.array(z.string().trim().min(1)).min(1);
const criticalityMapSchema = z
  .object({ low: roleList.optional(), medium: roleList.optional(), high: roleList.optional() })
  .strict();

/**
 * Load the criticality mapping from the environment, or the defaults when it
 * is unset. SHAREPOINT_CRITICALITY_MAP is a JSON object such as
 * {"low":["read"],"medium":["write","contribute"],"high":["owner","full control"]};
 * levels it omits keep their defaults.
 *
 * An invalid value throws instead of falling back to the defaults: a silent
 * fallback could give a sensitive document a lower criticality than intended.
 */
export function loadCriticalityMap(env: Record<string, string | undefined> = process.env): CriticalityMapConfig {
  const raw = env.SHAREPOINT_CRITICALITY_MAP;
  if (!raw?.trim()) return DEFAULT_CRITICALITY_MAP;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new InvalidCriticalityMapError('not valid JSON');
  }
  const parsed = criticalityMapSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new InvalidCriticalityMapError(`${issue.path.join('.') || 'value'}: ${issue.message}`);
  }
  return {
    low: parsed.data.low ?? DEFAULT_CRITICALITY_MAP.low,
    medium: parsed.data.medium ?? DEFAULT_CRITICALITY_MAP.medium,
    high: parsed.data.high ?? DEFAULT_CRITICALITY_MAP.high,
  };
}

/**
 * Map a set of SharePoint permissions to a QMS criticality_level.
 *
 * Strategy:
 *   - Extract all role names from all permission entries
 *   - Find the HIGHEST matching criticality (high > medium > low)
 *   - If there are no permissions at all, use 'high' (fail closed)
 *   - If no role matches the map, default to 'low'
 *
 * This follows the principle that if a document has high-level
 * permissions (owner/admin), it's likely more sensitive.
 */
export function mapPermissionsToCriticality(
  permissions: SharePointPermission[],
  critMap: CriticalityMapConfig = loadCriticalityMap(),
): CriticalityLevel {

  // Collect all role strings (lowercased) from all permission entries
  const allRoles: string[] = [];
  for (const perm of permissions) {
    for (const role of perm.roles) {
      allRoles.push(role.toLowerCase().trim());
    }
  }

  if (allRoles.length === 0) {
    return 'high'; // No readable permissions: fail closed, most restrictive level
  }

  // Check from highest to lowest
  const hasHigh = allRoles.some((role) =>
    critMap.high.some((mapRole) => role.includes(mapRole.toLowerCase())),
  );
  if (hasHigh) return 'high';

  const hasMedium = allRoles.some((role) =>
    critMap.medium.some((mapRole) => role.includes(mapRole.toLowerCase())),
  );
  if (hasMedium) return 'medium';

  return 'low';
}

/**
 * Get a human-readable description of the mapping for display in admin UI.
 */
export function getCriticalityMapDescription(map: CriticalityMapConfig = loadCriticalityMap()): {
  map: CriticalityMapConfig;
  description: string;
} {

  const description = [
    `LOW  ← SharePoint roles: ${map.low.join(', ')}`,
    `MEDIUM ← SharePoint roles: ${map.medium.join(', ')}`,
    `HIGH ← SharePoint roles: ${map.high.join(', ')}`,
  ].join('\n');

  return { map, description };
}
