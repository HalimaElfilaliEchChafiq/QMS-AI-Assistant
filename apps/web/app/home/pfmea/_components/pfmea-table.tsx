'use client';

import { useMemo, useState } from 'react';

import Link from 'next/link';

import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/utils';

import { apLabel } from '~/components/quality/ap-badge';
import { formatDate } from '~/components/quality/format';
import {
  DataTable,
  HeadRow,
  SortTh,
  Td,
  Th,
  Tr,
  nextSort,
} from '~/components/quality/table';
import pathsConfig from '~/config/paths.config';
import { AP_ORDER, type ActionPriority } from '~/lib/cockpit';

export interface PfmeaSummary {
  id: string;
  process: string;
  product: string;
  rowCount: number;
  review: number;
  counts: Record<ActionPriority, number>;
  createdOn: string;
}

type SortKey = 'process' | 'rows' | 'H' | 'created';

const COUNT_TEXT: Record<ActionPriority, string> = {
  H: 'text-ap-high',
  M: 'text-ap-medium',
  L: 'text-ap-low',
};
const SEGMENT: Record<ActionPriority, string> = {
  H: 'bg-ap-high',
  M: 'bg-ap-medium',
  L: 'bg-ap-low',
};

/** The share of rows at each priority, as one bar; the counts beside it carry the numbers. */
function ApProfile({
  counts,
  total,
}: {
  counts: Record<ActionPriority, number>;
  total: number;
}) {
  if (total === 0)
    return (
      <span className="bg-muted block h-1.5 w-full rounded-full" aria-hidden />
    );
  return (
    <span
      className="bg-muted flex h-1.5 w-full overflow-hidden rounded-full"
      aria-hidden
    >
      {AP_ORDER.map((ap) =>
        counts[ap] > 0 ? (
          <span
            key={ap}
            className={SEGMENT[ap]}
            style={{ width: `${(counts[ap] / total) * 100}%` }}
          />
        ) : null,
      )}
    </span>
  );
}

export function PfmeaTable({ reports }: { reports: PfmeaSummary[] }) {
  const [query, setQuery] = useState('');
  const [highOnly, setHighOnly] = useState(false);
  const [sort, setSort] = useState<{
    key: SortKey;
    direction: 'asc' | 'desc';
  } | null>({ key: 'created', direction: 'desc' });

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = reports.filter(
      (r) =>
        (!highOnly || r.counts.H > 0) &&
        (!needle || `${r.process} ${r.product}`.toLowerCase().includes(needle)),
    );
    if (!sort) return rows;
    const value = (r: PfmeaSummary) =>
      sort.key === 'process'
        ? r.process
        : sort.key === 'rows'
          ? r.rowCount
          : sort.key === 'H'
            ? r.counts.H
            : r.createdOn;
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const order =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y));
      return sort.direction === 'asc' ? order : -order;
    });
  }, [reports, query, highOnly, sort]);

  const direction = (key: SortKey) =>
    sort?.key === key ? sort.direction : null;
  // A review column of zeros is noise: it appears only when a PFMEA has rows to fix.
  const showReview = reports.some((r) => r.review > 0);
  const totals = AP_ORDER.map(
    (ap) => [ap, reports.reduce((n, r) => n + r.counts[ap], 0)] as const,
  );

  return (
    <section className="bg-surface rounded-md border" aria-label="PFMEAs">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by process or product"
          aria-label="Filter PFMEAs"
          className="h-8 w-64 text-sm"
        />
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={highOnly}
            onChange={(e) => setHighOnly(e.target.checked)}
            className="accent-primary"
          />
          With AP High rows
        </label>
        <p className="text-muted-foreground ml-auto text-xs tabular-nums">
          {visible.length === reports.length
            ? `${reports.length} PFMEAs`
            : `${visible.length} of ${reports.length} PFMEAs`}
          {', '}
          {totals.map(([ap, n], i) => (
            <span key={ap}>
              {i > 0 ? ', ' : ''}
              <span className={cn('font-medium', n > 0 && COUNT_TEXT[ap])}>
                {n}
              </span>{' '}
              {apLabel(ap)}
            </span>
          ))}
        </p>
      </header>
      <DataTable>
        <HeadRow>
          <SortTh
            label="Process"
            direction={direction('process')}
            onSort={() => setSort(nextSort(sort, 'process'))}
          />
          <Th>Product</Th>
          <SortTh
            label="Rows"
            align="right"
            direction={direction('rows')}
            onSort={() => setSort(nextSort(sort, 'rows'))}
          />
          <SortTh
            label="High"
            align="right"
            direction={direction('H')}
            onSort={() => setSort(nextSort(sort, 'H'))}
            className="w-16"
          />
          <Th align="right" className="w-16">
            Medium
          </Th>
          <Th align="right" className="w-16">
            Low
          </Th>
          <Th className="w-40">
            <span title="Share of rows at AP High, Medium and Low">AP mix</span>
          </Th>
          {showReview ? <Th align="right">Needs review</Th> : null}
          <SortTh
            label="Created"
            align="right"
            direction={direction('created')}
            onSort={() => setSort(nextSort(sort, 'created'))}
          />
        </HeadRow>
        <tbody>
          {visible.length === 0 ? (
            <tr>
              <td
                colSpan={showReview ? 9 : 8}
                className="text-muted-foreground px-4 py-6 text-sm"
              >
                No PFMEA matches these filters.
              </td>
            </tr>
          ) : (
            visible.map((r) => (
              <Tr key={r.id}>
                <Td>
                  <Link
                    href={`${pathsConfig.app.pfmea}/${r.id}`}
                    className="text-primary font-medium hover:underline focus-visible:underline"
                  >
                    {r.process}
                  </Link>
                </Td>
                <Td className="text-muted-foreground">{r.product}</Td>
                <Td align="right" className="tabular-nums">
                  {r.rowCount}
                </Td>
                {AP_ORDER.map((ap) => (
                  <Td
                    key={ap}
                    align="right"
                    className={cn(
                      'tabular-nums',
                      r.counts[ap] > 0
                        ? cn('font-semibold', COUNT_TEXT[ap])
                        : 'text-muted-foreground',
                    )}
                  >
                    {r.counts[ap]}
                  </Td>
                ))}
                <Td>
                  <ApProfile counts={r.counts} total={r.rowCount} />
                </Td>
                {showReview ? (
                  <Td
                    align="right"
                    className={cn(
                      'tabular-nums',
                      r.review > 0
                        ? 'text-warning font-medium'
                        : 'text-muted-foreground',
                    )}
                  >
                    {r.review}
                  </Td>
                ) : null}
                <Td align="right" className="whitespace-nowrap tabular-nums">
                  {formatDate(r.createdOn)}
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </DataTable>
    </section>
  );
}
