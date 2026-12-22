import {
  ClipboardCheck,
  FileSearch,
  FileUp,
  FolderSync,
  Gauge,
  LineChart,
  MessageSquare,
  ScrollText,
  Settings,
  ShieldCheck,
  Target,
  User,
  Users,
} from 'lucide-react';
import { z } from 'zod';

import { NavigationConfigSchema } from '@kit/ui/navigation-schema';

import pathsConfig from '~/config/paths.config';

const iconClasses = 'w-4';

/** The Administration group: shown to admins only (the admin routes refuse everyone else). */
const ADMIN_GROUP = 'common:routes.admin';

const routes = [
  {
    label: 'common:routes.application',
    children: [
      {
        label: 'common:routes.home',
        path: pathsConfig.app.home,
        Icon: <Gauge className={iconClasses} />,
        end: true,
      },
      {
        label: 'common:routes.chat',
        path: pathsConfig.app.chat,
        Icon: <MessageSquare className={iconClasses} />,
      },
    ],
  },
  {
    label: 'common:routes.qmsTools',
    collapsible: true,
    collapsed: false,
    children: [
      {
        label: 'common:routes.pfmea',
        path: pathsConfig.app.pfmea,
        Icon: <ShieldCheck className={iconClasses} />,
      },
      {
        label: 'common:routes.verify',
        path: pathsConfig.app.verify,
        Icon: <FileSearch className={iconClasses} />,
      },
      {
        label: 'common:routes.eightD',
        path: pathsConfig.app.eightD,
        Icon: <Target className={iconClasses} />,
      },
      {
        label: 'common:routes.audit',
        path: pathsConfig.app.audit,
        Icon: <ClipboardCheck className={iconClasses} />,
      },
    ],
  },
  {
    // Only the signed-in person's own settings; plant settings are under Administration.
    label: 'Account',
    children: [
      {
        label: 'common:routes.profile',
        path: pathsConfig.app.profileSettings,
        Icon: <User className={iconClasses} />,
      },
    ],
  },
  {
    label: ADMIN_GROUP,
    collapsible: true,
    collapsed: false,
    children: [
      {
        label: 'common:routes.adminDocuments',
        path: pathsConfig.app.adminDocuments,
        Icon: <FileUp className={iconClasses} />,
      },
      {
        label: 'common:routes.adminUsers',
        path: pathsConfig.app.adminUsers,
        Icon: <Users className={iconClasses} />,
      },
      {
        label: 'common:routes.adminAuditTrail',
        path: pathsConfig.app.adminAuditTrail,
        Icon: <ScrollText className={iconClasses} />,
      },
      {
        label: 'common:routes.adminInsights',
        path: pathsConfig.app.adminInsights,
        Icon: <LineChart className={iconClasses} />,
      },
      {
        label: 'common:routes.adminSharepoint',
        path: pathsConfig.app.adminSharepoint,
        Icon: <FolderSync className={iconClasses} />,
      },
      {
        label: 'Model settings',
        path: pathsConfig.app.adminSettings,
        Icon: <Settings className={iconClasses} />,
      },
    ],
  },
] satisfies z.infer<typeof NavigationConfigSchema>['routes'];

export const navigationConfig = NavigationConfigSchema.parse({
  routes,
  style: process.env.NEXT_PUBLIC_NAVIGATION_STYLE,
  // Expanded unless NEXT_PUBLIC_HOME_SIDEBAR_COLLAPSED=true.
  sidebarCollapsed: process.env.NEXT_PUBLIC_HOME_SIDEBAR_COLLAPSED ?? 'false',
});

/** The navigation a user sees: without the Administration group unless they are an admin. */
export function navigationFor(isAdmin: boolean): typeof navigationConfig {
  if (isAdmin) return navigationConfig;
  return {
    ...navigationConfig,
    routes: navigationConfig.routes.filter(
      (item) => !('label' in item && item.label === ADMIN_GROUP),
    ),
  };
}
