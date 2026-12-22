import Link from 'next/link';

import { ChevronRight } from 'lucide-react';

/** The path from a list page to the record on screen; the last item is the current page. */
export function Breadcrumb({
  parents,
  current,
}: {
  parents: ReadonlyArray<{ label: string; href: string }>;
  current: string;
}) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="text-muted-foreground flex items-center gap-1 text-xs">
        {parents.map((p) => (
          <li key={p.href} className="flex items-center gap-1">
            <Link
              href={p.href}
              className="hover:text-foreground focus-visible:text-foreground hover:underline focus-visible:underline"
            >
              {p.label}
            </Link>
            <ChevronRight className="h-3 w-3" aria-hidden />
          </li>
        ))}
        <li aria-current="page" className="text-foreground tabular-nums">
          {current}
        </li>
      </ol>
    </nav>
  );
}
