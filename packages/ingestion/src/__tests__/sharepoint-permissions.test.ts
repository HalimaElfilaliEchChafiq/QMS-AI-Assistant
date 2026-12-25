import { describe, expect, it } from 'vitest';

import type { SharePointPermission } from '../sharepoint-connector';
import {
  DEFAULT_AUDIENCE_POLICY,
  InvalidAudiencePolicyError,
  describeAudiencePolicy,
  loadAudiencePolicy,
  mapPermissionsToCriticality,
} from '../sharepoint-permissions';

const owners: SharePointPermission = {
  id: 'o',
  roles: ['owner'],
  grantedToV2: { siteGroup: { displayName: 'Quality Site Owners' } },
};
const user = (name: string, role = 'read'): SharePointPermission => ({
  id: name,
  roles: [role],
  grantedToV2: { user: { displayName: name } },
});
const group = (name: string, role = 'read'): SharePointPermission => ({
  id: name,
  roles: [role],
  grantedToV2: { group: { displayName: name } },
});
const siteGroup = (name: string, role = 'read'): SharePointPermission => ({
  id: name,
  roles: [role],
  grantedToV2: { siteGroup: { displayName: name } },
});
const link = (scope: string): SharePointPermission => ({
  id: scope,
  roles: ['read'],
  link: { scope, type: 'view' },
});
const map = (...p: SharePointPermission[]) =>
  mapPermissionsToCriticality(p, DEFAULT_AUDIENCE_POLICY);

describe('loadAudiencePolicy', () => {
  it('uses the defaults when unset and reads a JSON list', () => {
    expect(loadAudiencePolicy({})).toBe(DEFAULT_AUDIENCE_POLICY);
    expect(loadAudiencePolicy({ SHAREPOINT_ORG_WIDE_GROUPS: ' ' })).toBe(
      DEFAULT_AUDIENCE_POLICY,
    );
    expect(
      loadAudiencePolicy({ SHAREPOINT_ORG_WIDE_GROUPS: '["Atlas All Staff"]' }),
    ).toEqual({ orgWideGroups: ['Atlas All Staff'] });
  });

  it('rejects invalid values instead of falling back', () => {
    for (const value of ['[', '"Everyone"', '[]', '[""]', '{"groups":[]}']) {
      expect(
        () => loadAudiencePolicy({ SHAREPOINT_ORG_WIDE_GROUPS: value }),
        value,
      ).toThrow(InvalidAudiencePolicyError);
    }
  });
});

describe('mapPermissionsToCriticality', () => {
  it('is low only when the file is open to the whole organisation', () => {
    expect(map(owners, group('Everyone except external users'))).toBe('low');
    expect(map(owners, link('organization'))).toBe('low');
    expect(map(owners, link('anonymous'))).toBe('low');
    expect(map(owners, siteGroup(' all employees '))).toBe('low');
  });

  it('is medium for any other group, whatever the role', () => {
    expect(map(owners, siteGroup('Quality Site Members', 'write'))).toBe(
      'medium',
    );
    expect(map(owners, group('Plant Managers'))).toBe('medium');
    expect(map(owners, group('Plant Managers'), user('A. Moreau'))).toBe(
      'medium',
    );
  });

  it('is high when only named people can read the file, even with read access', () => {
    expect(map(owners, user('A. Moreau'), user('K. Brandt'))).toBe('high');
    expect(map(owners, link('users'))).toBe('high');
    expect(
      map({
        id: 'perm-direct',
        roles: ['read'],
        grantedTo: { user: { displayName: 'A. Moreau' } },
      }),
    ).toBe('high');
  });

  it('fails closed: owners only, nothing readable or unknown grant shapes', () => {
    expect(map()).toBe('high');
    expect(map(owners)).toBe('high');
    expect(map({ id: 'x', roles: ['read'] })).toBe('high');
    expect(
      map({
        id: 'x',
        roles: [],
        grantedToV2: { group: { displayName: 'Everyone' } },
      }),
    ).toBe('high');
  });

  it('matches group names exactly, not by substring', () => {
    expect(map(group('Everyone in Quality'))).toBe('medium');
    expect(
      mapPermissionsToCriticality([group('Atlas All Staff')], {
        orgWideGroups: ['Atlas All Staff'],
      }),
    ).toBe('low');
    expect(
      mapPermissionsToCriticality([group('Everyone')], {
        orgWideGroups: ['Atlas All Staff'],
      }),
    ).toBe('medium');
  });

  it('ignores owner grants even to an organisation-wide group', () => {
    expect(map(group('Everyone', 'owner'))).toBe('high');
    expect(map({ ...group('Everyone'), roles: ['owner', 'read'] })).toBe('low');
  });
});

describe('describeAudiencePolicy', () => {
  it('describes the three levels with the configured groups', () => {
    const { policy, description } = describeAudiencePolicy({
      orgWideGroups: ['Atlas All Staff'],
    });
    expect(policy.orgWideGroups).toEqual(['Atlas All Staff']);
    expect(description).toHaveLength(3);
    expect(description[0]).toContain('Atlas All Staff');
  });
});
