/**
 * SharePoint permissions -> QMS criticality, by audience.
 *
 * Criticality says who may read a document, so it is derived from who can
 * read the file in SharePoint, not from the strongest role name present:
 *
 *   - low:    readable organisation-wide (an organisation or anonymous
 *             sharing link, or a grant to a configured organisation-wide group)
 *   - medium: readable by a group that is not organisation-wide
 *   - high:   readable only by named people, or nothing readable at all
 *
 * Owner grants are ignored: site owners can read every file, so they say
 * nothing about the intended audience. A grantee the code does not
 * recognise never widens the audience, so unknown shapes fail closed.
 * Group names are compared exactly (trimmed, case-insensitive).
 *
 * The organisation-wide groups are configurable with
 * SHAREPOINT_ORG_WIDE_GROUPS (a JSON array of group display names).
 */
import { z } from 'zod';

import type { SharePointPermission } from './sharepoint-connector';

export type CriticalityLevel = 'low' | 'medium' | 'high';

export interface AudiencePolicy {
  /** Group display names that mean "everyone in the organisation". */
  orgWideGroups: string[];
}

export const DEFAULT_AUDIENCE_POLICY: AudiencePolicy = {
  orgWideGroups: [
    'Everyone',
    'Everyone except external users',
    'All Users',
    'All Employees',
  ],
};

/** Sharing-link scopes that open a file to the whole organisation or beyond. */
const ORG_WIDE_LINK_SCOPES = new Set(['organization', 'anonymous']);
const OWNER_ROLE = 'owner';

/** SHAREPOINT_ORG_WIDE_GROUPS is set but is not a valid list. */
export class InvalidAudiencePolicyError extends Error {
  constructor(detail: string) {
    super(`SHAREPOINT_ORG_WIDE_GROUPS is invalid: ${detail}`);
    this.name = 'InvalidAudiencePolicyError';
  }
}

const groupList = z.array(z.string().trim().min(1)).min(1);

/**
 * The audience policy from the environment, or the defaults when unset.
 * An invalid value throws: a silent fallback could publish a restricted
 * document more widely than intended.
 */
export function loadAudiencePolicy(
  env: Record<string, string | undefined> = process.env,
): AudiencePolicy {
  const raw = env.SHAREPOINT_ORG_WIDE_GROUPS;
  if (!raw?.trim()) return DEFAULT_AUDIENCE_POLICY;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new InvalidAudiencePolicyError('not valid JSON');
  }
  const parsed = groupList.safeParse(json);
  if (!parsed.success)
    throw new InvalidAudiencePolicyError(parsed.error.issues[0]!.message);
  return { orgWideGroups: parsed.data };
}

const normalize = (name: string) => name.trim().toLowerCase();

type Audience = 'organisation' | 'group' | 'people';

/** The audience a single grant opens the file to, or null when it says nothing (owners, unknown shapes). */
function grantAudience(
  permission: SharePointPermission,
  orgWide: Set<string>,
): Audience | null {
  const roles = permission.roles.map(normalize);
  if (roles.length === 0 || roles.every((r) => r === OWNER_ROLE)) return null;
  if (
    permission.link?.scope &&
    ORG_WIDE_LINK_SCOPES.has(normalize(permission.link.scope))
  )
    return 'organisation';
  const group =
    permission.grantedToV2?.group?.displayName ??
    permission.grantedToV2?.siteGroup?.displayName;
  if (group !== undefined)
    return orgWide.has(normalize(group)) ? 'organisation' : 'group';
  if (permission.grantedToV2?.user || permission.grantedTo?.user)
    return 'people';
  // Links scoped to specific users also name people.
  if (permission.link?.scope && normalize(permission.link.scope) === 'users')
    return 'people';
  return null;
}

/** Criticality of a file from its permissions: the broadest audience decides. */
export function mapPermissionsToCriticality(
  permissions: SharePointPermission[],
  policy: AudiencePolicy = loadAudiencePolicy(),
): CriticalityLevel {
  const orgWide = new Set(policy.orgWideGroups.map(normalize));
  const audiences = new Set(permissions.map((p) => grantAudience(p, orgWide)));
  if (audiences.has('organisation')) return 'low';
  if (audiences.has('group')) return 'medium';
  return 'high';
}

/** The policy and a plain description for the admin page. */
export function describeAudiencePolicy(
  policy: AudiencePolicy = loadAudiencePolicy(),
): { policy: AudiencePolicy; description: string[] } {
  return {
    policy,
    description: [
      `Low: shared with the whole organisation (organisation or anonymous link, or the groups ${policy.orgWideGroups.join(', ')}).`,
      'Medium: shared with any other group.',
      'High: shared only with named people, or no readable permissions. Owner grants are ignored.',
    ],
  };
}
