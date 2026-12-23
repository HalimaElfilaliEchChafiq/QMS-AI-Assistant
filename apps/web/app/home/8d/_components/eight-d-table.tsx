'use client';

import { useMemo, useState } from 'react';

import Link from 'next/link';

import { cn } from '@kit/ui/utils';

import {
  FilterBar,
  FilterSummary,
  SearchField,
} from '~/components/quality/filter-bar';
import { formatDate, relativeDue } from '~/components/quality/format';
import { StatusPill } from '~/components/quality/pills';
import { Segmented } from '~/components/quality/segmented';
import {
  DataTable,
  HeadRow,
  SortTh,
  SpanRow,
  Td,
  Th,
  Tr,
  nextSort,
} from '~/components/quality/table';
import pathsConfig from '~/config/paths.config';

const DISCIPLINE_COUNT = 8;
/** PR-QA-14 section 3.7: an 8D is closed within 30 calendar days of the complaint. */
const CLOSURE_TARGET_DAYS = 30;

export interface EightDRow {
  id: string;
  reference: string;
  title: string;
  customer: string;
  part: string;
  receivedOn: string;
  /** The customer's own complaint number, when it differs from the 8D reference. */
  complaintRef: string | null;
  /** The D1 team leader, who owns the report; null until D1 names one. */
  owner: string | null;
  /** Null when the stored report no longer matches the schema. */
  status: {
    closed: boolean;
    ageDays: number;
    completedSteps: number;
    currentStep: string | null;
  } | null;
}

type StateFilter = 'all' | 'open' | 'closed';
type SortKey = 'reference' | 'received' | 'age';

/** Disciplines complete, as eight marks; the status pill beside it names the current step. */
function DisciplineTrack({ done }: { done: number }) {
  return (
    <span
      className="flex gap-0.5"
      role="img"
      aria-label={`${done} of ${DISCIPLINE_COUNT} disciplines complete`}
    >
      {Array.from({ length: DISCIPLINE_COUNT }, (_, i) => (
        <span
          key={i}
          className={cn(
            'h-2 w-3 rounded-sm',
            i < done ? 'bg-foreground/70' : 'bg-border',
          )}
        />
      ))}
    </span>
  );
}

export function EightDTable({ rows }: { rows: EightDRow[] }) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<StateFilter>('all');
  const [sort, setSort] = useState<{
    key: SortKey;
    direction: 'asc' | 'desc';
  } | null>({ key: 'received', direction: 'desc' });

  const counts = useMemo(
    () => ({
      open: rows.filter((r) => r.status && !r.status.closed).length,
      closed: rows.filter((r) => r.status?.closed).length,
    }),
    [rows],
  );

  const oldestOpen = rows
    .filter((r) => r.status && !r.status.closed)
    .reduce<
      number | null
    >((max, r) => Math.max(max ?? 0, r.status!.ageDays), null);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (state === 'open' && (!r.status || r.status.closed)) return false;
      if (state === 'closed' && !r.status?.closed) return false;
      return (
        !needle ||
        [r.reference, r.complaintRef, r.title, r.customer, r.part, r.owner]
          .filter(Boolean)
          .some((v) => v!.toLowerCase().includes(needle))
      );
    });
    if (!sort) return filtered;
    const value = (r: EightDRow): string | number =>
      sort.key === 'reference'
        ? r.reference
        : sort.key === 'age'
          ? (r.status?.ageDays ?? -1)
          : r.receivedOn;
    return [...filtered].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const order =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      return sort.direction === 'asc' ? order : -order;
    });
  }, [rows, query, state, sort]);

  const direction = (key: SortKey) =>
    sort?.key === key ? sort.direction : null;

  return (
    <div className="flex flex-col gap-3">
      <FilterBar>
        <SearchField
          label="Search 8D reports"
          placeholder="Search 8D, customer, part or owner"
          value={query}
          onChange={setQuery}
        />
        <Segmented
          label="State"
          value={state}
          onChange={setState}
          options={[
            { value: 'all', label: `All ${rows.length}` },
            { value: 'open', label: `Open ${counts.open}` },
            { value: 'closed', label: `Closed ${counts.closed}` },
          ]}
        />
        <FilterSummary>
          {visible.length === rows.length
            ? `${rows.length} reports`
            : `${visible.length} of ${rows.length} reports`}
          {counts.open > 0
            ? ` · ${counts.open} open · oldest ${oldestOpen ?? 0} d`
            : ' · none open'}
        </FilterSummary>
      </FilterBar>
      <section className="bg-surface rounded-md border" aria-label="8D reports">
        <DataTable>
          <HeadRow>
            <SortTh
              label="8D"
              direction={direction('reference')}
              onSort={() => setSort(nextSort(sort, 'reference'))}
              className="w-36"
            />
            <Th>Complaint</Th>
            <Th>Customer and part</Th>
            <Th>Owner</Th>
            <SortTh
              label="Received"
              direction={direction('received')}
              onSort={() => setSort(nextSort(sort, 'received'))}
            />
            <Th>Progress</Th>
            <SortTh
              label="Open for"
              align="right"
              direction={direction('age')}
              onSort={() => setSort(nextSort(sort, 'age'))}
            />
          </HeadRow>
          <tbody>
            {visible.length === 0 ? (
              <SpanRow colSpan={7}>
                <p className="text-muted-foreground text-sm">
                  No 8D report matches these filters.
                </p>
              </SpanRow>
            ) : (
              visible.map((r) => (
                <Tr key={r.id}>
                  <Td className="whitespace-nowrap">
                    <Link
                      href={`${pathsConfig.app.eightD}/${r.id}`}
                      className="text-primary font-medium hover:underline focus-visible:underline"
                    >
                      {r.reference}
                    </Link>
                  </Td>
                  <Td>
                    <div className="leading-snug">{r.title}</div>
                    {r.complaintRef && r.complaintRef !== r.reference ? (
                      <div className="text-muted-foreground mt-0.5 text-xs">
                        Customer ref. {r.complaintRef}
                      </div>
                    ) : null}
                  </Td>
                  <Td>
                    <div className="leading-snug whitespace-nowrap">
                      {r.customer}
                    </div>
                    <div className="text-muted-foreground mt-0.5 text-xs whitespace-nowrap">
                      {r.part}
                    </div>
                  </Td>
                  <Td
                    className={cn(
                      'whitespace-nowrap',
                      !r.owner && 'text-muted-foreground',
                    )}
                  >
                    {r.owner ?? 'Not named'}
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums">
                    {formatDate(r.receivedOn)}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {!r.status ? (
                      <StatusPill tone="danger">Invalid report data</StatusPill>
                    ) : (
                      <span className="flex items-center gap-3">
                        <DisciplineTrack done={r.status.completedSteps} />
                        {r.status.closed ? (
                          <StatusPill tone="success">Closed</StatusPill>
                        ) : (
                          <StatusPill tone="info">
                            At {r.status.currentStep ?? 'D8'}
                          </StatusPill>
                        )}
                      </span>
                    )}
                  </Td>
                  <Td align="right" className="whitespace-nowrap tabular-nums">
                    {r.status ? (
                      r.status.closed ? (
                        <>
                          <div className="text-muted-foreground">
                            Closed in {r.status.ageDays} d
                          </div>
                          {/* A late closure stays visible after the report is closed. */}
                          {r.status.ageDays > CLOSURE_TARGET_DAYS ? (
                            <div className="text-warning mt-0.5 text-xs">
                              {r.status.ageDays - CLOSURE_TARGET_DAYS} d late
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <div>{r.status.ageDays} d</div>
                          <div
                            className={cn(
                              'mt-0.5 text-xs',
                              r.status.ageDays > CLOSURE_TARGET_DAYS
                                ? 'text-danger'
                                : 'text-muted-foreground',
                            )}
                          >
                            Closure{' '}
                            {relativeDue(
                              CLOSURE_TARGET_DAYS - r.status.ageDays,
                            )}
                          </div>
                        </>
                      )
                    ) : null}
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
