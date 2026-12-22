'use client';

import { useMemo, useState } from 'react';

import Link from 'next/link';

import { cn } from '@kit/ui/utils';

import {
  FilterBar,
  FilterSummary,
  SearchField,
} from '~/components/quality/filter-bar';
import { formatDate } from '~/components/quality/format';
import { Segmented } from '~/components/quality/segmented';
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
  /** Step 6 actions planned and not yet completed. */
  openActions: number;
  /** AP High rows with no prevention or detection action. */
  highWithoutAction: number;
  createdOn: string;
}

type SortKey = 'process' | 'rows' | ActionPriority | 'open' | 'created';
type Scope = 'all' | 'high';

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
const AP_HEADER: Record<ActionPriority, string> = {
  H: 'High',
  M: 'Medium',
  L: 'Low',
};

/** The share of rows at each priority, as one bar; the counts beside it carry the numbers. */
function ApProfile({
  counts,
  total,
}: {
  counts: Record<ActionPriority, number>;
  total: number;
}) {
  return (
    <span
      className="bg-muted flex h-1.5 w-full overflow-hidden rounded-full"
      aria-hidden
    >
      {total > 0
        ? AP_ORDER.map((ap) =>
            counts[ap] > 0 ? (
              <span
                key={ap}
                className={SEGMENT[ap]}
                style={{ width: `${(counts[ap] / total) * 100}%` }}
              />
            ) : null,
          )
        : null}
    </span>
  );
}

export function PfmeaTable({ reports }: { reports: PfmeaSummary[] }) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [sort, setSort] = useState<{
    key: SortKey;
    direction: 'asc' | 'desc';
  } | null>({ key: 'created', direction: 'desc' });

  const withHigh = reports.filter((r) => r.counts.H > 0).length;
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = reports.filter(
      (r) =>
        (scope === 'all' || r.counts.H > 0) &&
        (!needle || `${r.process} ${r.product}`.toLowerCase().includes(needle)),
    );
    if (!sort) return rows;
    const value = (r: PfmeaSummary): number | string => {
      switch (sort.key) {
        case 'process':
          return r.process;
        case 'rows':
          return r.rowCount;
        case 'open':
          return r.openActions;
        case 'created':
          return r.createdOn;
        default:
          return r.counts[sort.key];
      }
    };
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const order =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y));
      return sort.direction === 'asc' ? order : -order;
    });
  }, [reports, query, scope, sort]);

  const direction = (key: SortKey) =>
    sort?.key === key ? sort.direction : null;
  // A review column of zeros is noise: it appears only when a PFMEA has rows to fix.
  const showReview = reports.some((r) => r.review > 0);
  const totalRows = reports.reduce((n, r) => n + r.rowCount, 0);
  const totalOpen = reports.reduce((n, r) => n + r.openActions, 0);
  const columns = showReview ? 10 : 9;

  return (
    <div className="flex flex-col gap-3">
      <FilterBar>
        <SearchField
          label="Search PFMEAs"
          placeholder="Search process or product"
          value={query}
          onChange={setQuery}
        />
        <Segmented
          label="Action Priority"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: `All ${reports.length}` },
            { value: 'high', label: `With AP High ${withHigh}` },
          ]}
        />
        <FilterSummary>
          {totalRows} rows, {totalOpen} open action{totalOpen === 1 ? '' : 's'}
        </FilterSummary>
      </FilterBar>
      <section className="bg-surface rounded-md border" aria-label="PFMEAs">
        <DataTable>
          <HeadRow>
            <SortTh
              label="Process"
              direction={direction('process')}
              onSort={() => setSort(nextSort(sort, 'process'))}
            />
            <Th className="w-64">Product</Th>
            <SortTh
              label="Rows"
              align="right"
              direction={direction('rows')}
              onSort={() => setSort(nextSort(sort, 'rows'))}
              className="w-20"
            />
            {AP_ORDER.map((ap) => (
              <SortTh
                key={ap}
                label={AP_HEADER[ap]}
                align="right"
                direction={direction(ap)}
                onSort={() => setSort(nextSort(sort, ap))}
                className="w-24"
              />
            ))}
            <Th className="w-40 pl-6">
              <span title="Share of rows at AP High, Medium and Low">
                AP mix
              </span>
            </Th>
            <SortTh
              label="Open actions"
              align="right"
              direction={direction('open')}
              onSort={() => setSort(nextSort(sort, 'open'))}
              className="w-32"
            />
            {showReview ? (
              <Th align="right" className="w-28">
                Needs review
              </Th>
            ) : null}
            <SortTh
              label="Created"
              align="right"
              direction={direction('created')}
              onSort={() => setSort(nextSort(sort, 'created'))}
              className="w-32"
            />
          </HeadRow>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={columns}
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
                  <Td className="pl-6">
                    <ApProfile counts={r.counts} total={r.rowCount} />
                  </Td>
                  <Td align="right" className="tabular-nums">
                    {r.openActions}
                    {r.highWithoutAction > 0 ? (
                      <span className="text-warning block text-xs font-medium">
                        {r.highWithoutAction} High without action
                      </span>
                    ) : null}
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
          <tfoot>
            <tr className="border-t">
              <td
                colSpan={columns}
                className="text-muted-foreground px-4 py-2 text-xs tabular-nums"
              >
                {visible.length === reports.length
                  ? `${reports.length} PFMEAs`
                  : `${visible.length} of ${reports.length} PFMEAs`}
              </td>
            </tr>
          </tfoot>
        </DataTable>
      </section>
    </div>
  );
}
