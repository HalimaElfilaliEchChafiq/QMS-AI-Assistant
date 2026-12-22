import { AppLogo } from '~/components/app-logo';

/**
 * Layout shared by the not-found and error pages: the product mark, a status
 * code in monospace, a short explanation and the actions that can fix it.
 */
export function StatusPage(props: {
  code: string;
  title: React.ReactNode;
  description: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <div className={'bg-background flex min-h-screen flex-col'}>
      <header className={'border-border border-b px-6 py-4'}>
        <AppLogo href={'/home'} />
      </header>

      <main
        className={
          'mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-6'
        }
      >
        <p className={'text-muted-foreground font-mono text-sm'}>
          {props.code}
        </p>

        <div className={'flex flex-col gap-2'}>
          <h1 className={'text-foreground text-2xl font-semibold'}>
            {props.title}
          </h1>
          <p className={'text-muted-foreground'}>{props.description}</p>
        </div>

        <div className={'flex flex-wrap gap-3'}>{props.actions}</div>
      </main>
    </div>
  );
}
