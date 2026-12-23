import Link from 'next/link';

import { cn } from '@kit/ui/utils';

import { ApBadge } from '~/components/quality/ap-badge';
import {
  formatDate,
  formatMonth,
  relativeDue,
} from '~/components/quality/format';
import { PanelEmpty } from '~/components/quality/panel';
import { StatusPill, type StatusTone } from '~/components/quality/pills';
import {
  type ActionRecord,
  type ActionStatus,
  type ComplaintStatus,
  type CoverageHeatmap,
  type OwnerLoad,
  type ReviewDue,
  daysBetween,
} from '~/lib/cockpit';

/* ------------------------------------------------------------------ KPIs */

export interface Kpi {
  label: string;
  value: number;
  detail: string;
  /** Highlights the detail line as a problem (overdue items). */
  alert?: boolean;
  href: string;
}

export function KpiStrip({ items }: { items: Kpi[] }) {
  return (
    <dl className="bg-surface grid grid-cols-2 divide-y rounded-md border lg:grid-cols-4 lg:divide-x lg:divide-y-0">
      {items.map((kpi) => (
        <div key={kpi.label} className="px-5 py-4">
          <dt className="text-muted-foreground text-xs font-medium">
            <Link
              href={kpi.href}
              className="hover:text-foreground focus-visible:text-foreground"
            >
              {kpi.label}
            </Link>
          </dt>
          <dd className="mt-1 flex items-baseline gap-3">
            <span className="text-2xl font-semibold tabular-nums">
              {kpi.value}
            </span>
            <span
              className={cn(
                'text-xs tabular-nums',
                kpi.alert ? 'text-danger font-medium' : 'text-muted-foreground',
              )}
            >
              {kpi.detail}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* --------------------------------------------------- actions by owner */

export function ActionsByOwner({ owners }: { owners: OwnerLoad[] }) {
  if (owners.length === 0)
    return (
      <PanelEmpty>
        No open actions. New actions come from PFMEA rows, 8D reports and audit
        findings.
      </PanelEmpty>
    );
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-muted-foreground border-b text-left text-xs">
          <th scope="col" className="py-2 pr-4 pl-4 font-medium">
            Owner
          </th>
          <th scope="col" className="py-2 pr-4 text-right font-medium">
            Open
          </th>
          <th scope="col" className="py-2 pr-4 text-right font-medium">
            Overdue
          </th>
        </tr>
      </thead>
      <tbody>
        {owners.map((o) => (
          <tr key={o.owner} className="border-b last:border-b-0">
            <td className="py-2 pr-4 pl-4">{o.owner}</td>
            <td className="py-2 pr-4 text-right tabular-nums">{o.open}</td>
            <td className="py-2 pr-4 text-right tabular-nums">
              {o.overdue > 0 ? (
                <span className="text-danger font-medium">
                  {o.overdue}
                  <span className="text-xs font-normal">
                    {' '}
                    (oldest {o.oldestOverdueDays} d)
                  </span>
                </span>
              ) : (
                <span className="text-muted-foreground">0</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ----------------------------------------------------- open actions table */

const STATUS_LABEL: Record<ActionStatus, string> = {
  open: 'Open',
  // The AIAG-VDA status the PFMEA grid uses for the same stage.
  in_progress: 'Implementation pending',
  done: 'Done',
};
const STATUS_TONE: Record<ActionStatus, StatusTone> = {
  open: 'neutral',
  in_progress: 'info',
  done: 'success',
};
const SOURCE_LABEL: Record<ActionRecord['source'], string> = {
  pfmea: 'PFMEA',
  '8d': '8D',
  audit: 'Audit',
};

export function OpenActionsTable({
  actions,
  today,
  limit,
  showAllHref,
  showFewerHref,
}: {
  actions: ActionRecord[];
  today: string;
  /** Rows shown; null shows every open action. */
  limit: number | null;
  showAllHref: string;
  showFewerHref: string;
}) {
  if (actions.length === 0) return <PanelEmpty>No open actions.</PanelEmpty>;
  const shown = limit === null ? actions : actions.slice(0, limit);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground border-b text-left text-xs">
            <th scope="col" className="w-24 py-2 pr-2 pl-4 font-medium">
              AP
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Action
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Process
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Owner
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Due
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((a) => {
            const daysLeft = daysBetween(today, a.due_date);
            return (
              <tr
                key={a.id}
                className="hover:bg-surface-sunken border-b last:border-b-0"
              >
                <td className="py-2 pr-2 pl-4 align-top">
                  {a.action_priority ? (
                    <ApBadge ap={a.action_priority} />
                  ) : (
                    <span
                      className="text-muted-foreground pl-1"
                      title={`${SOURCE_LABEL[a.source]} actions carry no Action Priority`}
                    >
                      <span aria-hidden>{'\u2013'}</span>
                      <span className="sr-only">No Action Priority</span>
                    </span>
                  )}
                </td>
                <td className="py-2 pr-4 align-top">
                  <div className="leading-snug">{a.title}</div>
                  {a.source_ref ? (
                    <div className="text-muted-foreground mt-0.5 text-xs">
                      {a.source_ref.startsWith(SOURCE_LABEL[a.source])
                        ? a.source_ref
                        : `${SOURCE_LABEL[a.source]} ${a.source_ref}`}
                    </div>
                  ) : null}
                </td>
                <td className="py-2 pr-4 align-top whitespace-nowrap">
                  {a.process}
                </td>
                <td className="py-2 pr-4 align-top whitespace-nowrap">
                  {a.owner_name}
                </td>
                <td className="py-2 pr-4 align-top whitespace-nowrap tabular-nums">
                  <div>{formatDate(a.due_date)}</div>
                  <div
                    className={cn(
                      'text-xs',
                      daysLeft < 0
                        ? 'text-danger font-medium'
                        : 'text-muted-foreground',
                    )}
                  >
                    {relativeDue(daysLeft)}
                  </div>
                </td>
                <td className="py-2 pr-4 align-top">
                  <StatusPill tone={STATUS_TONE[a.status]}>
                    {STATUS_LABEL[a.status]}
                  </StatusPill>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {limit !== null && actions.length > limit ? (
        <p className="border-t px-4 py-2 text-xs">
          <Link
            href={showAllHref}
            scroll={false}
            className="text-primary font-medium hover:underline"
          >
            Show all {actions.length} open actions
          </Link>
        </p>
      ) : limit === null && actions.length > 0 ? (
        <p className="border-t px-4 py-2 text-xs">
          <Link
            href={showFewerHref}
            scroll={false}
            className="text-primary font-medium hover:underline"
          >
            Show fewer
          </Link>
        </p>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------- audit coverage map */

// Capped at the mid-dark step: the heat-map must not outweigh the AP High actions above it.
const SEQ = ['bg-seq-1', 'bg-seq-2', 'bg-seq-3'] as const;

function cellClass(audits: number, max: number): string {
  const step = Math.min(
    SEQ.length - 1,
    Math.max(0, Math.ceil((audits / Math.max(1, max)) * SEQ.length) - 1),
  );
  return cn(
    SEQ[step],
    step === SEQ.length - 1 ? 'text-primary-foreground' : 'text-foreground',
  );
}

export interface HeatmapRows {
  /** Header of the row column. */
  header: string;
  /** Row label, for example "Chapter 8". */
  label: (row: string) => string;
  /** Note on an uncovered row, for example "1 of 12 not covered". */
  uncoveredNote: (row: string) => string;
}

const CLAUSE_ROWS: HeatmapRows = {
  header: 'Clause',
  label: (c) => c,
  uncoveredNote: () => 'not covered',
};

export function CoverageHeatmapView({
  map,
  programTitle,
  rows = CLAUSE_ROWS,
}: {
  map: CoverageHeatmap;
  programTitle: string;
  rows?: HeatmapRows;
}) {
  if (map.clauses.length === 0)
    return (
      <PanelEmpty>
        No audit programme yet. Plan one in the audit programme screen.
      </PanelEmpty>
    );
  const uncovered = new Set(map.uncovered);
  return (
    <div className="overflow-x-auto px-4 py-3">
      <table
        className="w-full table-fixed border-separate border-spacing-0.5 text-xs"
        style={{
          minWidth: `${10 + map.processes.length * 7}rem`,
        }}
      >
        <caption className="sr-only">
          Planned audits per {rows.header.toLowerCase()} and process in{' '}
          {programTitle}. Empty cells: the process does not include the clause.
        </caption>
        <colgroup>
          <col className="w-40" />
          {map.processes.map((p) => (
            <col key={p.id} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th
              scope="col"
              className="text-muted-foreground pb-1 text-left align-bottom font-medium"
            >
              {rows.header}
            </th>
            {map.processes.map((p) => (
              <th
                key={p.id}
                scope="col"
                className="text-muted-foreground px-0.5 pb-1 text-center align-bottom leading-tight font-medium whitespace-nowrap"
              >
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {map.clauses.map((clause) => (
            <tr key={clause}>
              <th
                scope="row"
                className="pr-2 text-left font-normal whitespace-nowrap tabular-nums"
              >
                {rows.label(clause)}
                {uncovered.has(clause) ? (
                  <span className="text-warning ml-1.5 font-medium">
                    {rows.uncoveredNote(clause)}
                  </span>
                ) : null}
              </th>
              {map.processes.map((p) => {
                const cell = map.cells[clause]?.[p.id];
                return (
                  <td key={p.id} className="p-0">
                    {cell ? (
                      <span
                        className={cn(
                          'flex h-6 items-center justify-center rounded-sm font-medium tabular-nums',
                          cellClass(cell.audits, map.maxAudits),
                        )}
                        title={`${rows.label(clause)} in ${p.name}: ${cell.audits} audit${cell.audits === 1 ? '' : 's'} (${cell.months.map(formatMonth).join(', ')})`}
                      >
                        {cell.audits}
                        {/* The months are in the tooltip for the pointer; screen readers get them here. */}
                        <span className="sr-only">
                          {` audit${cell.audits === 1 ? '' : 's'}: ${cell.months.map(formatMonth).join(', ')}`}
                        </span>
                      </span>
                    ) : (
                      <span className="bg-surface-sunken text-muted-foreground flex h-6 items-center justify-center rounded-sm">
                        <span aria-hidden>–</span>
                        <span className="sr-only">Not in scope</span>
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span>Planned audits in the cycle:</span>
        {Array.from({ length: map.maxAudits }, (_, i) => i + 1).map((n) => (
          <span key={n} className="flex items-center gap-1.5">
            <span
              className={cn(
                'inline-block h-2.5 w-4 rounded-sm',
                cellClass(n, map.maxAudits).split(' ')[0],
              )}
              aria-hidden
            />{' '}
            {n}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span
            className="bg-surface-sunken text-muted-foreground inline-flex h-2.5 w-4 items-center justify-center rounded-sm border text-[10px] leading-none"
            aria-hidden
          >
            –
          </span>{' '}
          {rows.header.toLowerCase()} not in the process scope
        </span>
      </p>
    </div>
  );
}

/* ------------------------------------------------------- reviews due */

/** Reviews listed on the cockpit, most urgent first; the rest are counted. */
const REVIEW_ROWS = 3;

export function ReviewsDueList({ items }: { items: ReviewDue[] }) {
  if (items.length === 0)
    return <PanelEmpty>No document review due in the next 30 days.</PanelEmpty>;
  const hidden = items.length - REVIEW_ROWS;
  return (
    <ul className="divide-y">
      {items.slice(0, REVIEW_ROWS).map((d) => (
        <li
          key={d.id}
          className="flex items-start justify-between gap-4 px-4 py-2.5 text-sm"
        >
          <div className="min-w-0">
            <div className="line-clamp-2">{d.title}</div>
            {d.owner ? (
              <div className="text-muted-foreground text-xs">{d.owner}</div>
            ) : null}
          </div>
          <div className="shrink-0 text-right tabular-nums">
            <div>{formatDate(d.review_due)}</div>
            <div
              className={cn(
                'text-xs',
                d.daysLeft < 0
                  ? 'text-danger font-medium'
                  : 'text-muted-foreground',
              )}
            >
              {relativeDue(d.daysLeft)}
            </div>
          </div>
        </li>
      ))}
      {hidden > 0 ? (
        <li className="text-muted-foreground px-4 py-2 text-xs">
          {hidden} more due within 30 days
        </li>
      ) : null}
    </ul>
  );
}

/* -------------------------------------------------------- complaints */

export function ComplaintList({
  items,
  href,
}: {
  items: ComplaintStatus[];
  href: (id: string) => string;
}) {
  if (items.length === 0)
    return <PanelEmpty>No customer complaint recorded.</PanelEmpty>;
  return (
    <ul className="divide-y">
      {items.map((c) => (
        <li key={c.id}>
          <Link
            href={href(c.id)}
            className="hover:bg-surface-sunken focus-visible:bg-surface-sunken block px-4 py-2.5"
          >
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-xs font-medium">{c.reference}</span>
              <span
                className={cn(
                  'text-xs',
                  c.closed ? 'text-success' : 'text-muted-foreground',
                )}
              >
                {c.closed
                  ? `Closed in ${c.ageDays} d`
                  : `Open ${c.ageDays} d, at ${c.currentStep ?? 'D8'}`}
              </span>
            </div>
            <div className="mt-0.5 truncate text-sm">{c.title}</div>
            <div className="text-muted-foreground mt-0.5 truncate text-xs">
              {c.customer}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
