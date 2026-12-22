import type { JwtPayload } from '@supabase/supabase-js';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarNavigation,
  SidebarTrigger,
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
        {/* The collapse control lives here, not above every page title; collapsed, it replaces the logo. */}
        <div className={'flex h-8 items-center justify-between gap-2'}>
          <div className="min-w-0 group-data-[collapsible=icon]:hidden">
            <AppLogo className={'max-w-full'} />
          </div>
          <SidebarTrigger className="text-muted-foreground hover:text-foreground h-8 w-8 shrink-0" />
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
