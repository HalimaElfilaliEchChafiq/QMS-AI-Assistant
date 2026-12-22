import { describe, expect, it } from 'vitest';

import { navigationFor } from '~/config/navigation.config';
import pathsConfig from '~/config/paths.config';

const paths = (isAdmin: boolean) =>
  navigationFor(isAdmin).routes.flatMap((item) =>
    'children' in item
      ? item.children.map((c) => c.path)
      : 'path' in item
        ? [item.path]
        : [],
  );

const ADMIN_PATHS = [
  pathsConfig.app.adminDocuments,
  pathsConfig.app.adminUsers,
  pathsConfig.app.adminAuditTrail,
  pathsConfig.app.adminInsights,
  pathsConfig.app.adminSharepoint,
  pathsConfig.app.adminSettings,
];

describe('navigationFor', () => {
  it('shows the administration pages to admins only', () => {
    for (const path of ADMIN_PATHS) {
      expect(paths(true)).toContain(path);
      expect(paths(false)).not.toContain(path);
    }
  });

  it('shows the workspace pages to everyone', () => {
    for (const path of [
      pathsConfig.app.home,
      pathsConfig.app.chat,
      pathsConfig.app.pfmea,
      pathsConfig.app.eightD,
    ]) {
      expect(paths(false)).toContain(path);
    }
  });
});
