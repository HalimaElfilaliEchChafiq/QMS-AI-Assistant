import { describe, expect, it } from 'vitest';

import { NavigationConfigSchema } from '@kit/ui/navigation-schema';

const parse = (child: Record<string, unknown>, extra = {}) =>
  NavigationConfigSchema.parse({
    routes: [{ label: 'Workspace', children: [child] }],
    ...extra,
  });

describe('NavigationConfigSchema', () => {
  it('leaves omitted optional fields undefined, so items get no empty sub-menu', () => {
    const config = parse({ label: 'Chat', path: '/home/chat' });
    const group = config.routes[0];
    if (!group || !('children' in group))
      throw new Error('expected a route group');
    const item = group.children[0]!;

    expect(item.children).toBeUndefined();
    expect(item.end).toBeUndefined();
    expect(item.collapsible).toBeUndefined();
    expect(item.collapsed).toBeUndefined();
  });

  it('keeps values that are set', () => {
    const config = parse({
      label: 'Admin',
      path: '/home/admin',
      end: true,
      children: [{ label: 'Users', path: '/home/admin/users' }],
    });
    const group = config.routes[0];
    if (!group || !('children' in group))
      throw new Error('expected a route group');

    expect(group.children[0]!.end).toBe(true);
    expect(group.children[0]!.children).toHaveLength(1);
  });

  it('reads the collapsed flag as a boolean and treats a missing one as expanded', () => {
    expect(
      parse({ label: 'Chat', path: '/c' }, { sidebarCollapsed: 'true' })
        .sidebarCollapsed,
    ).toBe(true);
    expect(
      parse({ label: 'Chat', path: '/c' }, { sidebarCollapsed: 'false' })
        .sidebarCollapsed,
    ).toBe(false);
    expect(parse({ label: 'Chat', path: '/c' }).sidebarCollapsed).toBe(false);
  });
});
