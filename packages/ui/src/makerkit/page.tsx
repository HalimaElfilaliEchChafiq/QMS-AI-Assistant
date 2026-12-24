import * as React from 'react';

import { cn } from '../lib/utils';
import { SidebarTrigger } from '../shadcn/sidebar';
import { If } from './if';

export type PageLayoutStyle = 'sidebar' | 'header' | 'custom';

type PageProps = React.PropsWithChildren<{
  style?: PageLayoutStyle;
  contentContainerClassName?: string;
  className?: string;
  sticky?: boolean;
}>;

// Off by default: the app shell puts the sidebar trigger in the sidebar header.
const ENABLE_SIDEBAR_TRIGGER =
  process.env.NEXT_PUBLIC_ENABLE_SIDEBAR_TRIGGER === 'true';

export function Page(props: PageProps) {
  switch (props.style) {
    case 'header':
      return <PageWithHeader {...props} />;

    case 'custom':
      return props.children;

    default:
      return <PageWithSidebar {...props} />;
  }
}

function PageWithSidebar(props: PageProps) {
  const { Navigation, Children, MobileNavigation } = getSlotsFromPage(props);

  return (
    <div className={cn('flex min-w-0 flex-1', props.className)}>
      {Navigation}

      <div
        className={
          props.contentContainerClassName ??
          'mx-auto flex h-screen w-full min-w-0 flex-col overflow-hidden bg-inherit'
        }
      >
        {MobileNavigation}

        <main
          className={
            'bg-background relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 lg:px-0'
          }
        >
          {Children}
        </main>
      </div>
    </div>
  );
}

export function PageMobileNavigation(
  props: React.PropsWithChildren<{
    className?: string;
  }>,
) {
  return (
    <div
      className={cn(
        'flex w-full items-center border-b px-4 py-2 lg:hidden lg:px-0',
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}

function PageWithHeader(props: PageProps) {
  const { Navigation, Children, MobileNavigation } = getSlotsFromPage(props);

  return (
    <div className={cn('flex h-screen flex-1 flex-col', props.className)}>
      <div
        className={
          props.contentContainerClassName ?? 'flex flex-1 flex-col space-y-4'
        }
      >
        <div
          className={cn(
            'bg-muted/40 dark:border-border dark:shadow-primary/10 flex h-14 items-center justify-between px-4 lg:justify-start lg:shadow-xs',
            {
              'sticky top-0 z-10 backdrop-blur-md': props.sticky ?? true,
            },
          )}
        >
          <div
            className={'hidden w-full flex-1 items-center space-x-8 lg:flex'}
          >
            {Navigation}
          </div>

          {MobileNavigation}
        </div>

        <main className={'container flex flex-1 flex-col'}>{Children}</main>
      </div>
    </div>
  );
}

export function PageBody(
  props: React.PropsWithChildren<{
    className?: string;
  }>,
) {
  const className = cn('flex w-full flex-1 flex-col lg:px-4', props.className);

  return <div className={className}>{props.children}</div>;
}

export function PageNavigation(props: React.PropsWithChildren) {
  return <div className={'flex-1 bg-inherit'}>{props.children}</div>;
}

export function PageDescription(props: React.PropsWithChildren) {
  return <p className={'text-muted-foreground text-sm'}>{props.children}</p>;
}

export function PageTitle(props: React.PropsWithChildren) {
  return (
    <h1
      className={
        'font-heading text-foreground text-2xl leading-8 font-semibold tracking-tight'
      }
    >
      {props.children}
    </h1>
  );
}

export function PageHeaderActions(props: React.PropsWithChildren) {
  return <div className={'flex items-center space-x-2'}>{props.children}</div>;
}

export function PageHeader({
  children,
  title,
  description,
  eyebrow,
  className,
  displaySidebarTrigger = ENABLE_SIDEBAR_TRIGGER,
}: React.PropsWithChildren<{
  className?: string;
  title?: string | React.ReactNode;
  description?: string | React.ReactNode;
  /** Shown above the title, for example a breadcrumb back to the parent list. */
  eyebrow?: React.ReactNode;
  displaySidebarTrigger?: boolean;
}>) {
  return (
    <div
      className={cn(
        'flex items-center justify-between py-5 lg:px-4',
        className,
      )}
    >
      <div className={'flex min-w-0 flex-col gap-y-1'}>
        {/*
          The sidebar trigger sits on its own row above the title, with the
          breadcrumb when there is one, so the title, description and page
          content share one left edge.
        */}
        {displaySidebarTrigger || eyebrow ? (
          <div className="flex min-h-5 items-center gap-x-2.5">
            {displaySidebarTrigger ? (
              <SidebarTrigger className="text-muted-foreground hover:text-secondary-foreground -ml-0.5 hidden h-4.5 w-4.5 cursor-pointer lg:inline-flex" />
            ) : null}
            {displaySidebarTrigger && eyebrow ? (
              <span
                className="bg-border hidden h-4 w-px lg:inline-block"
                aria-hidden
              />
            ) : null}
            {eyebrow}
          </div>
        ) : null}

        <If condition={title}>
          <PageTitle>{title}</PageTitle>
        </If>

        <If condition={description}>
          <PageDescription>{description}</PageDescription>
        </If>
      </div>

      {children}
    </div>
  );
}

function getSlotsFromPage(props: React.PropsWithChildren) {
  return React.Children.toArray(props.children).reduce<{
    Children: React.ReactElement | null;
    Navigation: React.ReactElement | null;
    MobileNavigation: React.ReactElement | null;
  }>(
    (acc, child) => {
      if (!React.isValidElement(child)) {
        return acc;
      }

      if (child.type === PageNavigation) {
        return {
          ...acc,
          Navigation: child,
        };
      }

      if (child.type === PageMobileNavigation) {
        return {
          ...acc,
          MobileNavigation: child,
        };
      }

      return {
        ...acc,
        Children: child,
      };
    },
    {
      Children: null,
      Navigation: null,
      MobileNavigation: null,
    },
  );
}
