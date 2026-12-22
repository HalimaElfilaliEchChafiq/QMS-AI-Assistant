import type { JwtPayload } from '@supabase/supabase-js';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarNavigation,
} from '@kit/ui/shadcn-sidebar';

import { AppLogo } from '~/components/app-logo';
import { CommandPalette } from '~/components/command-palette';
import { ProfileAccountDropdownContainer } from '~/components/personal-account-dropdown-container';
import { navigationFor } from '~/config/navigation.config';
import type { SidebarAccount } from '~/lib/server/load-account';

export function HomeSidebar(props: {
  account?: SidebarAccount;
  user: JwtPayload;
}) {
  return (
    <Sidebar collapsible={'icon'}>
      <SidebarHeader className={'gap-3 pt-4'}>
        <div className={'flex h-8 items-center justify-between space-x-2'}>
          <div>
            <AppLogo className={'max-w-full'} />
          </div>
        </div>
        <CommandPalette isAdmin={props.account?.role === 'admin'} />
      </SidebarHeader>

      <SidebarContent>
        <SidebarNavigation
          config={navigationFor(props.account?.role === 'admin')}
        />
      </SidebarContent>

      <SidebarFooter>
        <ProfileAccountDropdownContainer
          user={props.user}
          account={props.account}
        />
      </SidebarFooter>
    </Sidebar>
  );
}
