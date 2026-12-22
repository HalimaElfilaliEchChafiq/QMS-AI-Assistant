import Link from 'next/link';

import { cn } from '@kit/ui/utils';

/** A flat bordered section with a compact header: the building block of the work screens. */
export function Panel({
  title,
  description,
  href,
  hrefLabel,
  className,
  children,
}: React.PropsWithChildren<{
  title: string;
  description?: string;
  href?: string;
  hrefLabel?: string;
  className?: string;
}>) {
  const id = `panel-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'bg-surface flex min-w-0 flex-col rounded-md border',
        className,
      )}
    >
      <header className="flex items-baseline justify-between gap-4 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 id={id} className="text-sm font-semibold">
            {title}
          </h2>
          {description ? (
            <p className="text-muted-foreground mt-0.5 text-xs">
              {description}
            </p>
          ) : null}
        </div>
        {href ? (
          <Link
            href={href}
            className="text-primary shrink-0 text-xs font-medium hover:underline focus-visible:underline"
          >
            {hrefLabel ?? 'View all'}
          </Link>
        ) : null}
      </header>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

/** Empty state inside a panel: what is missing and what to do. */
export function PanelEmpty({ children }: React.PropsWithChildren) {
  return (
    <p className="text-muted-foreground px-4 py-8 text-center text-sm">
      {children}
    </p>
  );
}
