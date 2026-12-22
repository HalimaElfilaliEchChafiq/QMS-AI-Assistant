import { use } from 'react';

import { cookies } from 'next/headers';

import {
  Page,
  PageLayoutStyle,
  PageMobileNavigation,
  PageNavigation,
} from '@kit/ui/page';
import { SidebarProvider } from '@kit/ui/shadcn-sidebar';

import { AppLogo } from '~/components/app-logo';
import { navigationConfig } from '~/config/navigation.config';
import { withI18n } from '~/lib/i18n/with-i18n';
import { loadSidebarAccount } from '~/lib/server/load-account';
import { requireUserInServerComponent } from '~/lib/server/require-user-in-server-component';

// home imports
import { HomeMenuNavigation } from './_components/home-menu-navigation';
import { HomeMobileNavigation } from './_components/home-mobile-navigation';
import { HomeSidebar } from './_components/home-sidebar';

function HomeLayout({ children }: React.PropsWithChildren) {
  const style = use(getLayoutStyle());

  if (style === 'sidebar') {
    return <SidebarLayout>{children}</SidebarLayout>;
  }

  return <HeaderLayout>{children}</HeaderLayout>;
}

export default withI18n(HomeLayout);

function SidebarLayout({ children }: React.PropsWithChildren) {
  const sidebarOpen = !navigationConfig.sidebarCollapsed;
  const user = use(requireUserInServerComponent());
  const account = use(loadSidebarAccount(user.sub as string));

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <Page style={'sidebar'}>
        <PageNavigation>
          <HomeSidebar user={user} account={account ?? undefined} />
        </PageNavigation>

        <PageMobileNavigation className={'flex items-center justify-between'}>
          <MobileNavigation isAdmin={account?.role === 'admin'} />
        </PageMobileNavigation>

        {children}
      </Page>
    </SidebarProvider>
  );
}

function HeaderLayout({ children }: React.PropsWithChildren) {
  const user = use(requireUserInServerComponent());
  const account = use(loadSidebarAccount(user.sub as string));
  const isAdmin = account?.role === 'admin';

  return (
    <Page style={'header'}>
      <PageNavigation>
        <HomeMenuNavigation isAdmin={isAdmin} />
      </PageNavigation>

      <PageMobileNavigation className={'flex items-center justify-between'}>
        <MobileNavigation isAdmin={isAdmin} />
      </PageMobileNavigation>

      {children}
    </Page>
  );
}

function MobileNavigation({ isAdmin }: { isAdmin: boolean }) {
  return (
    <>
      <AppLogo />

      <HomeMobileNavigation isAdmin={isAdmin} />
    </>
  );
}

async function getLayoutStyle() {
  const cookieStore = await cookies();

  return (
    (cookieStore.get('layout-style')?.value as PageLayoutStyle) ??
    navigationConfig.style
  );
}
