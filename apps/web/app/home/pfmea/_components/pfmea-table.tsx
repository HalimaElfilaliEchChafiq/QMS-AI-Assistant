'use client';

import { useMemo, useState } from 'react';

import Link from 'next/link';

import { TriangleAlert } from 'lucide-react';

import { cn } from '@kit/ui/utils';

import { ApBadge } from '~/components/quality/ap-badge';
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
  /** Open actions past their target date. */
  overdueActions: number;
  /** AP High rows with no prevention or detection action. */
  highWithoutAction: number;
  /** When the report's content last changed: a PFMEA is a living document. */
  revisedOn: string;
}

type SortKey =
  | 'process'
  | 'rows'
  | ActionPriority
  | 'open'
  | 'uncovered'
  | 'revised';
type Scope = 'all' | 'high';

/** Column headers name the measure, so the counts do not read as a generic priority. */
const AP_HEADER: Record<ActionPriority, string> = {
  H: 'AP High',
  M: 'AP Medium',
  L: 'AP Low',
};

export function PfmeaTable({ reports }: { reports: PfmeaSummary[] }) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [sort, setSort] = useState<{
    key: SortKey;
    direction: 'asc' | 'desc';
  } | null>({ key: 'revised', direction: 'desc' });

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
        case 'uncovered':
          return r.highWithoutAction;
        case 'revised':
          return r.revisedOn;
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
          {visible.length === reports.length
            ? `${reports.length} PFMEAs`
            : `${visible.length} of ${reports.length} PFMEAs`}
          {` · ${totalRows} failure chains · ${totalOpen} open PFMEA action${totalOpen === 1 ? '' : 's'}`}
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
              label="Failure chains"
              align="right"
              direction={direction('rows')}
              onSort={() => setSort(nextSort(sort, 'rows'))}
              className="w-36"
            />
            {AP_ORDER.map((ap) => (
              <SortTh
                key={ap}
                label={AP_HEADER[ap]}
                align="right"
                direction={direction(ap)}
                onSort={() => setSort(nextSort(sort, ap))}
                className="w-28"
              />
            ))}
            <SortTh
              label="Open actions"
              align="right"
              direction={direction('open')}
              onSort={() => setSort(nextSort(sort, 'open'))}
              className="w-40"
            />
            <SortTh
              label="AP High without action"
              align="right"
              direction={direction('uncovered')}
              onSort={() => setSort(nextSort(sort, 'uncovered'))}
              className="w-52"
            />
            {showReview ? (
              <Th align="right" className="w-28">
                Needs review
              </Th>
            ) : null}
            <SortTh
              label="Last revised"
              align="right"
              direction={direction('revised')}
              onSort={() => setSort(nextSort(sort, 'revised'))}
              className="w-36"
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
                        r.counts[ap] === 0 && 'text-muted-foreground',
                      )}
                    >
                      {/* The letter carries the priority; colour is never the only signal. */}
                      {r.counts[ap] > 0 ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <ApBadge ap={ap} />
                          {r.counts[ap]}
                        </span>
                      ) : (
                        0
                      )}
                    </Td>
                  ))}
                  {/* One line per row: the overdue count follows the total. */}
                  <Td align="right" className="whitespace-nowrap tabular-nums">
                    {r.openActions}
                    {r.overdueActions > 0 ? (
                      <span className="text-danger text-xs font-medium">
                        {' · '}
                        {r.overdueActions} overdue
                      </span>
                    ) : null}
                  </Td>
                  <Td
                    align="right"
                    className={cn(
                      'tabular-nums',
                      // Red as in the grid's own notice: AIAG-VDA requires an action on AP High.
                      r.highWithoutAction > 0
                        ? 'text-danger font-medium'
                        : 'text-muted-foreground',
                    )}
                  >
                    {/* The icon, as in the grid, so colour is not the only signal. */}
                    {r.highWithoutAction > 0 ? (
                      <span className="inline-flex items-center gap-1.5">
                        <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
                        {r.highWithoutAction}
                      </span>
                    ) : (
                      0
                    )}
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
                    {formatDate(r.revisedOn)}
                  </Td>
                </Tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>
    </div>
  );
}
