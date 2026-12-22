import { describe, expect, it } from 'vitest';

import type { SharePointPermission } from '../sharepoint-connector';
import {
  DEFAULT_CRITICALITY_MAP,
  InvalidCriticalityMapError,
  getCriticalityMapDescription,
  loadCriticalityMap,
  mapPermissionsToCriticality,
} from '../sharepoint-permissions';

const perm = (...roles: string[]): SharePointPermission => ({ id: roles.join('-'), roles });

describe('loadCriticalityMap', () => {
  it('uses the defaults when the variable is unset or blank', () => {
    expect(loadCriticalityMap({})).toBe(DEFAULT_CRITICALITY_MAP);
    expect(loadCriticalityMap({ SHAREPOINT_CRITICALITY_MAP: '  ' })).toBe(DEFAULT_CRITICALITY_MAP);
  });

  it('overrides only the levels it names', () => {
    const map = loadCriticalityMap({ SHAREPOINT_CRITICALITY_MAP: '{"high":["owner"]}' });
    expect(map).toEqual({ ...DEFAULT_CRITICALITY_MAP, high: ['owner'] });
  });

  it('throws on invalid JSON, wrong types, empty lists and unknown keys instead of falling back', () => {
    const bad = ['{low:', '{"low":"read"}', '{"medium":[]}', '{"critical":["owner"]}', '[]'];
    for (const value of bad) {
      expect(() => loadCriticalityMap({ SHAREPOINT_CRITICALITY_MAP: value }), value).toThrow(InvalidCriticalityMapError);
    }
    expect(() => loadCriticalityMap({ SHAREPOINT_CRITICALITY_MAP: '{"low":"read"}' })).toThrow(/SHAREPOINT_CRITICALITY_MAP is invalid: low:/);
  });
});

describe('mapPermissionsToCriticality', () => {
  it('takes the highest level found across every permission entry', () => {
    expect(mapPermissionsToCriticality([perm('read'), perm('write')], DEFAULT_CRITICALITY_MAP)).toBe('medium');
    expect(mapPermissionsToCriticality([perm('read'), perm('sp.full control')], DEFAULT_CRITICALITY_MAP)).toBe('high');
  });

  it('matches roles case-insensitively and by substring', () => {
    expect(mapPermissionsToCriticality([perm('  Owner ')], DEFAULT_CRITICALITY_MAP)).toBe('high');
    expect(mapPermissionsToCriticality([perm('Contribute')], DEFAULT_CRITICALITY_MAP)).toBe('medium');
  });

  it('fails closed with no permissions and defaults to low for unknown roles', () => {
    expect(mapPermissionsToCriticality([], DEFAULT_CRITICALITY_MAP)).toBe('high');
    expect(mapPermissionsToCriticality([perm('guest')], DEFAULT_CRITICALITY_MAP)).toBe('low');
  });

  it('applies a custom map', () => {
    expect(mapPermissionsToCriticality([perm('read')], { low: ['none'], medium: ['none'], high: ['read'] })).toBe('high');
  });
});

describe('getCriticalityMapDescription', () => {
  it('lists the roles of each level', () => {
    const { map, description } = getCriticalityMapDescription({ low: ['read'], medium: ['write'], high: ['owner'] });
    expect(map.high).toEqual(['owner']);
    expect(description.split('\n')).toEqual(['LOW  ← SharePoint roles: read', 'MEDIUM ← SharePoint roles: write', 'HIGH ← SharePoint roles: owner']);
  });
});
