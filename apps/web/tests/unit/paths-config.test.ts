import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import pathsConfig from '~/config/paths.config';

const APP_DIR = fileURLToPath(new URL('../../app', import.meta.url));

/** URL of every page.tsx or route.ts under app/, with route groups such as (marketing) removed. */
function routeUrls(dir: string, found = new Set<string>()): Set<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) routeUrls(full, found);
    else if (/^(page\.tsx|route\.ts)$/.test(entry.name)) {
      const segments = relative(APP_DIR, dir)
        .split(sep)
        .filter((s) => s !== '' && !/^\(.*\)$/.test(s));
      found.add(`/${segments.join('/')}`);
    }
  }
  return found;
}

describe('paths config', () => {
  const urls = routeUrls(APP_DIR);

  it.each(Object.entries({ ...pathsConfig.auth, ...pathsConfig.app }))(
    '%s (%s) is a route of the app',
    (_name, path) => {
      expect(urls.has(path)).toBe(true);
    },
  );
});
