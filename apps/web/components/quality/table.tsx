import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

import { cn } from '@kit/ui/utils';

/**
 * The one table style of the work screens (docs/DESIGN.md, "Density"):
 * 12 px caption headers, 32 px rows (py-1.5 on 14 px text), row borders only.
 */
export function DataTable({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<'table'>) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full text-sm', className)} {...props}>
        {children}
      </table>
    </div>
  );
}

export function HeadRow({ children }: React.PropsWithChildren) {
  return (
    <thead>
      <tr className="text-muted-foreground border-b text-left text-xs">
        {children}
      </tr>
    </thead>
  );
}

type Align = 'left' | 'right' | 'center';

const ALIGN: Record<Align, string> = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
};

export function Th({
  align = 'left',
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<'th'> & { align?: Align }) {
  return (
    <th
      scope="col"
      className={cn(
        'relative px-3 py-2 font-medium first:pl-4 last:pr-4',
        ALIGN[align],
        className,
      )}
      {...props}
    >
      {children}
    </th>
  );
}

export type SortDirection = 'asc' | 'desc' | null;

/** A header cell that sorts its column; announces the order to assistive technology. */
export function SortTh({
  label,
  direction,
  onSort,
  align = 'left',
  className,
}: {
  label: string;
  direction: SortDirection;
  onSort: () => void;
  align?: Align;
  className?: string;
}) {
  const Icon =
    direction === 'asc'
      ? ArrowUp
      : direction === 'desc'
        ? ArrowDown
        : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={
        direction === 'asc'
          ? 'ascending'
          : direction === 'desc'
            ? 'descending'
            : 'none'
      }
      className={cn(
        'relative px-3 py-2 font-medium first:pl-4 last:pr-4',
        ALIGN[align],
        className,
      )}
    >
      <button
        type="button"
        onClick={onSort}
        className={cn(
          'hover:text-foreground focus-visible:ring-ring relative inline-flex items-center gap-1 rounded-sm focus-visible:ring-1 focus-visible:outline-hidden',
          direction ? 'text-foreground' : null,
        )}
      >
        {label}
        {/* The icon always trails the label; in right-aligned columns it hangs
            into the cell padding so the label stays flush with the numbers. */}
        <Icon
          className={cn(
            'h-3 w-3 shrink-0',
            direction ? null : 'opacity-40',
            align === 'right' ? 'absolute left-full ml-0.5' : null,
          )}
          aria-hidden
        />
      </button>
    </th>
  );
}

export function Tr({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<'tr'>) {
  return (
    <tr
      className={cn('hover:bg-muted/40 border-b last:border-b-0', className)}
      {...props}
    >
      {children}
    </tr>
  );
}

export function Td({
  align = 'left',
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<'td'> & { align?: Align }) {
  return (
    <td
      className={cn(
        'px-3 py-1.5 align-middle first:pl-4 last:pr-4',
        ALIGN[align],
        className,
      )}
      {...props}
    >
      {children}
    </td>
  );
}

/** A full-width row for loading skeletons and empty states. */
export function SpanRow({
  colSpan,
  children,
}: React.PropsWithChildren<{ colSpan: number }>) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-3">
        {children}
      </td>
    </tr>
  );
}

/** Cycles a column's sort: none, ascending, descending. */
export function nextSort<K extends string>(
  current: { key: K; direction: Exclude<SortDirection, null> } | null,
  key: K,
): { key: K; direction: Exclude<SortDirection, null> } | null {
  if (!current || current.key !== key) return { key, direction: 'asc' };
  if (current.direction === 'asc') return { key, direction: 'desc' };
  return null;
}
