import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB = resolve(__dirname, '../..');
const UI = resolve(WEB, '../../packages/ui/src');
const SKIP = new Set(['node_modules', '.next', 'tests']);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith('.tsx') ? [path] : [];
  });
}

const sources = [...tsxFiles(WEB), ...tsxFiles(UI)].map((path) => ({
  path,
  text: readFileSync(path, 'utf8'),
}));

describe('Tailwind group names', () => {
  it('every named group variant refers to a declared group', () => {
    const declared = new Set<string>();
    for (const { text } of sources)
      for (const m of text.matchAll(/(?<![\w-])group\/([\w-]+)/g))
        declared.add(m[1]!);

    const dangling: string[] = [];
    for (const { path, text } of sources)
      for (const m of text.matchAll(/\bgroup-[\w[\]=:-]+\/([\w-]+):/g))
        if (!declared.has(m[1]!))
          dangling.push(`${path.slice(WEB.length - 8)}: ${m[0]}`);

    expect(dangling).toEqual([]);
  });

  it('the app logo hides with the sidebar it sits in', () => {
    const logo = sources.find((s) => s.path.endsWith('app-logo.tsx'))!;
    expect(logo.text).toContain('group-data-[minimized=true]/sidebar-wrapper');
  });

  it('the sidebar wrapper around every page is a named group', () => {
    // A bare `group` here makes every unnamed group-hover in the content
    // react to the mouse anywhere on the page.
    const sidebar = sources.find((s) =>
      s.path.replaceAll('\\', '/').endsWith('shadcn/sidebar.tsx'),
    )!;
    const wrapper = sidebar.text.match(
      /'(group[^ ']*) text-sidebar-foreground/,
    );
    expect(wrapper?.[1]).toBe('group/sidebar-wrapper');
  });
});
