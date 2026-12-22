'use client';

import { Search } from 'lucide-react';

import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/utils';

/**
 * The one filter-bar pattern of every table (docs/DESIGN.md, "Layout"): above
 * the table card, search first, then segment controls, a plain-text summary
 * pushed to the right.
 */
export function FilterBar({
  children,
  className,
}: React.PropsWithChildren<{ className?: string }>) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      {children}
    </div>
  );
}

export function SearchField({
  label,
  placeholder,
  value,
  onChange,
  className,
}: {
  /** Accessible name, for example "Search documents". */
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={cn('relative w-full max-w-xs', className)}>
      <Search
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2"
        aria-hidden
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 pl-8"
      />
    </div>
  );
}

/** Counts or notes about the filtered table, right-aligned in the bar. */
export function FilterSummary({ children }: React.PropsWithChildren) {
  return (
    <p className="text-muted-foreground ml-auto text-sm tabular-nums">
      {children}
    </p>
  );
}
