import { z } from 'zod';

// Optional fields carry no .default(): zod 4 applies a default even inside
// .optional(), which would give every item an empty `children` array (an empty
// sub-menu in the sidebar) and `end: false` (deeper active-route matching).

const RouteMatchingEnd = z
  .union([
    z.boolean(),
    z.custom<(path: string) => boolean>((value) => typeof value === 'function'),
  ])
  .optional();

const Divider = z.object({
  divider: z.literal(true),
});

const RouteSubChild = z.object({
  label: z.string(),
  path: z.string(),
  Icon: z.custom<React.ReactNode>().optional(),
  end: RouteMatchingEnd,
  renderAction: z.custom<React.ReactNode>().optional(),
});

const RouteChild = z.object({
  label: z.string(),
  path: z.string(),
  Icon: z.custom<React.ReactNode>().optional(),
  end: RouteMatchingEnd,
  children: z.array(RouteSubChild).optional(),
  collapsible: z.boolean().optional(),
  collapsed: z.boolean().optional(),
  renderAction: z.custom<React.ReactNode>().optional(),
});

const RouteGroup = z.object({
  label: z.string(),
  collapsible: z.boolean().optional(),
  collapsed: z.boolean().optional(),
  children: z.array(RouteChild),
  renderAction: z.custom<React.ReactNode>().optional(),
});

export const NavigationConfigSchema = z.object({
  style: z.enum(['custom', 'sidebar', 'header']).default('sidebar'),
  sidebarCollapsed: z
    .enum(['false', 'true'])
    .optional()
    .transform((value) => value === `true`),
  sidebarCollapsedStyle: z.enum(['offcanvas', 'icon', 'none']).default('icon'),
  routes: z.array(z.union([RouteGroup, Divider])),
});
