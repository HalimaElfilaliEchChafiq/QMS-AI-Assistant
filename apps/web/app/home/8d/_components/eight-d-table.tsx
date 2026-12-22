'use client';

import { useMemo, useState } from 'react';

import Link from 'next/link';

import { Search } from 'lucide-react';

import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/utils';

import { formatDate } from '~/components/quality/format';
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

export interface EightDRow {
  id: string;
  reference: string;
  title: string;
  customer: string;
  part: string;
  receivedOn: string;
  /** The customer's own complaint number, when it differs from the 8D reference. */
  complaintRef: string | null;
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

function DisciplineTrack({ done, closed }: { done: number; closed: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex gap-0.5" aria-hidden>
        {Array.from({ length: DISCIPLINE_COUNT }, (_, i) => (
          <span
            key={i}
            className={cn(
              'h-2 w-3 rounded-sm',
              i < done
                ? closed
                  ? 'bg-success'
                  : 'bg-foreground/70'
                : 'bg-border',
            )}
          />
        ))}
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">
        {done} of {DISCIPLINE_COUNT}
      </span>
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

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (state === 'open' && (!r.status || r.status.closed)) return false;
      if (state === 'closed' && !r.status?.closed) return false;
      return (
        !needle ||
        [r.reference, r.complaintRef, r.title, r.customer, r.part]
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
    <section className="bg-surface rounded-md border" aria-label="8D reports">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <div className="relative w-72">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search 8D reports"
            placeholder="Search 8D, customer or part"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 pl-8"
          />
        </div>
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
      </header>
      <DataTable>
        <HeadRow>
          <SortTh
            label="8D"
            direction={direction('reference')}
            onSort={() => setSort(nextSort(sort, 'reference'))}
            className="w-36"
          />
          <Th>Complaint</Th>
          <Th>Customer</Th>
          <Th>Part</Th>
          <SortTh
            label="Received"
            direction={direction('received')}
            onSort={() => setSort(nextSort(sort, 'received'))}
          />
          <Th>Disciplines done</Th>
          <Th>Status</Th>
          <SortTh
            label="Age"
            align="right"
            direction={direction('age')}
            onSort={() => setSort(nextSort(sort, 'age'))}
          />
        </HeadRow>
        <tbody>
          {visible.length === 0 ? (
            <SpanRow colSpan={8}>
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
                    className="text-primary font-medium tabular-nums hover:underline focus-visible:underline"
                  >
                    {r.reference}
                  </Link>
                </Td>
                <Td>
                  <div className="leading-snug">{r.title}</div>
                  {r.complaintRef && r.complaintRef !== r.reference ? (
                    <div className="text-muted-foreground mt-0.5 text-xs tabular-nums">
                      Customer ref. {r.complaintRef}
                    </div>
                  ) : null}
                </Td>
                <Td className="whitespace-nowrap">{r.customer}</Td>
                <Td className="text-muted-foreground whitespace-nowrap">
                  {r.part}
                </Td>
                <Td className="whitespace-nowrap tabular-nums">
                  {formatDate(r.receivedOn)}
                </Td>
                <Td>
                  {r.status ? (
                    <DisciplineTrack
                      done={r.status.completedSteps}
                      closed={r.status.closed}
                    />
                  ) : null}
                </Td>
                <Td className="whitespace-nowrap">
                  {!r.status ? (
                    <StatusPill tone="danger">Invalid report data</StatusPill>
                  ) : r.status.closed ? (
                    <StatusPill tone="success">Closed</StatusPill>
                  ) : (
                    <StatusPill tone="info">
                      At {r.status.currentStep ?? 'D8'}
                    </StatusPill>
                  )}
                </Td>
                <Td
                  align="right"
                  className="text-muted-foreground whitespace-nowrap tabular-nums"
                >
                  {r.status ? (
                    <span
                      title={
                        r.status.closed
                          ? 'Days from receipt to closure'
                          : 'Days open so far'
                      }
                    >
                      {r.status.ageDays} d
                    </span>
                  ) : null}
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </DataTable>
    </section>
  );
}
