'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import Link from 'next/link';

import {
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileSearch,
  FileUp,
  LineChart,
  type LucideIcon,
  MessageSquare,
  RefreshCw,
  ScrollText,
  Settings,
  ShieldCheck,
  Target,
} from 'lucide-react';

import { Button } from '@kit/ui/button';
import { PageBody, PageHeader } from '@kit/ui/page';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@kit/ui/select';
import { Skeleton } from '@kit/ui/skeleton';

import { FilterBar, SearchField } from '~/components/quality/filter-bar';
import {
  formatDateTime,
  readableProgrammeMonth,
} from '~/components/quality/format';
import { humanise } from '~/components/quality/pills';
import {
  DataTable,
  HeadRow,
  SortTh,
  SpanRow,
  Td,
  Th,
  Tr,
} from '~/components/quality/table';
import pathsConfig from '~/config/paths.config';
import { splitEightDReferences } from '~/lib/insight-records';

interface AuditLog {
  id: string;
  user_id: string | null;
  user_name: string;
  user_email: string | null;
  action: string;
  document_id: string | null;
  document_title: string | null;
  query: string | null;
  created_at: string;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const PAGE_SIZE = 50;

/**
 * Every action the API routes write (grep "action: '" under app/api), grouped
 * by the area of the product it belongs to. The icon matches that area's
 * sidebar entry, so a row reads at a glance.
 */
const ACTION_GROUPS: {
  label: string;
  Icon: LucideIcon;
  actions: Record<string, string>;
}[] = [
  {
    label: 'Questions',
    Icon: MessageSquare,
    actions: { chat_query: 'Question' },
  },
  {
    label: 'Documents',
    Icon: FileUp,
    actions: {
      document_upload: 'Upload',
      document_edit: 'Document edit',
      document_reindex: 'Document re-index',
      export_document: 'Export',
    },
  },
  {
    label: 'PFMEA',
    Icon: ShieldCheck,
    actions: { pfmea_generation: 'PFMEA drafted', pfmea_edit: 'PFMEA saved' },
  },
  {
    label: 'Document check',
    Icon: FileSearch,
    actions: { verify_document: 'Document check' },
  },
  {
    label: '8D reports',
    Icon: Target,
    actions: {
      eight_d_create: '8D opened',
      eight_d_edit: '8D saved',
      '8d_root_cause': '8D root cause drafted',
    },
  },
  {
    label: 'Audit programme',
    Icon: ClipboardCheck,
    actions: {
      audit_program_plan: 'Programme planned',
      audit_plan_generation: 'Audit plan',
      checklist_generation: 'Checklist',
    },
  },
  {
    label: 'Insights',
    Icon: LineChart,
    actions: {
      insights_generation: 'Insights drafted',
      insight_deleted: 'Insight deleted',
    },
  },
  {
    label: 'Audit trail',
    Icon: ScrollText,
    actions: { audit_trail_export: 'Audit trail exported' },
  },
  {
    label: 'Administration',
    Icon: Settings,
    actions: {
      role_change: 'Access changed',
      llm_config_update: 'Model settings changed',
      embedding_reindex: 'Embedding re-index',
    },
  },
  {
    label: 'SharePoint',
    Icon: RefreshCw,
    actions: {
      sharepoint_sync: 'SharePoint sync',
      sharepoint_sync_complete: 'SharePoint sync finished',
    },
  },
];

const ACTION_INFO = new Map(
  ACTION_GROUPS.flatMap(({ Icon, actions }) =>
    Object.entries(actions).map(([value, label]) => [value, { label, Icon }]),
  ),
);

const ALL = 'all';
const MS_PER_HOUR = 3_600_000;

/** Period presets: hours back from now (an audit question is "what happened this week", not a date pair). */
const PERIODS = [
  { value: ALL, label: 'All time', hours: 0 },
  { value: '24h', label: 'Last 24 hours', hours: 24 },
  { value: '7d', label: 'Last 7 days', hours: 24 * 7 },
  { value: '30d', label: 'Last 30 days', hours: 24 * 30 },
  { value: '90d', label: 'Last 90 days', hours: 24 * 90 },
] as const;

type PeriodValue = (typeof PERIODS)[number]['value'];

interface Person {
  id: string;
  name: string | null;
  email: string | null;
}

function ActionCell({ action }: { action: string }) {
  const info = ACTION_INFO.get(action);
  const Icon = info?.Icon ?? ScrollText;
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <Icon className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden />
      {info?.label ?? humanise(action)}
    </span>
  );
}

/** Details text with every 8D reference linked to its report. */
function DetailsText({ text }: { text: string }) {
  return (
    <>
      {splitEightDReferences(readableProgrammeMonth(text)).map((segment, i) =>
        segment.kind === 'text' ? (
          segment.text
        ) : (
          <Link
            key={i}
            href={`${pathsConfig.app.eightD}/by-reference/${encodeURIComponent(segment.reference)}`}
            className="text-primary hover:underline focus-visible:underline"
          >
            {segment.reference}
          </Link>
        ),
      )}
    </>
  );
}

function relative(iso: string, now: number): string {
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export default function AuditTrailPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<string>(ALL);
  const [person, setPerson] = useState<string>(ALL);
  const [period, setPeriod] = useState<PeriodValue>(ALL);
  const [people, setPeople] = useState<Person[]>([]);
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
  const [now, setNow] = useState(0);
  // Times are shown in the viewer's zone; the header names it once loaded, so
  // the server render and the first client render agree.
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => {
    setZone(
      new Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' })
        .formatToParts(new Date())
        .find((part) => part.type === 'timeZoneName')?.value ?? null,
    );
  }, []);

  /** The filters as query parameters, shared by the table and the CSV export. */
  const filterParams = useCallback(() => {
    const params = new URLSearchParams({ sort: direction });
    if (action !== ALL) params.set('action', action);
    if (person !== ALL) params.set('user_id', person);
    const hours = PERIODS.find((p) => p.value === period)?.hours ?? 0;
    if (hours > 0)
      params.set(
        'from',
        new Date(Date.now() - hours * MS_PER_HOUR).toISOString(),
      );
    if (search.trim()) params.set('search', search.trim());
    return params;
  }, [action, direction, period, person, search]);

  function exportCsv() {
    const params = filterParams();
    params.set('format', 'csv');
    // The response is an attachment, so the page stays where it is.
    window.location.assign(`/api/admin/audit?${params.toString()}`);
  }

  // Each request gets a number; only the latest one may update the table.
  const requestRef = useRef(0);
  const fetchLogs = useCallback(
    async (page: number) => {
      const request = ++requestRef.current;
      const latest = () => requestRef.current === request;
      setLoading(true);
      setLoadError(null);
      const params = filterParams();
      params.set('page', String(page));
      params.set('limit', String(PAGE_SIZE));
      try {
        const res = await fetch(`/api/admin/audit?${params.toString()}`);
        const data = (await res.json().catch(() => ({}))) as {
          logs?: AuditLog[];
          pagination?: Pagination;
          error?: string;
        };
        if (!latest()) return;
        if (!res.ok)
          return setLoadError(
            data.error ?? 'The audit trail could not be loaded.',
          );
        setLogs(data.logs ?? []);
        setPagination(
          data.pagination ?? {
            page: 1,
            limit: PAGE_SIZE,
            total: 0,
            totalPages: 0,
          },
        );
        setNow(Date.now());
      } catch {
        if (latest()) setLoadError('The server could not be reached.');
      } finally {
        if (latest()) setLoading(false);
      }
    },
    [filterParams],
  );

  useEffect(() => {
    // The person filter lists every account; without it the trail still works.
    fetch('/api/admin/users')
      .then((res) =>
        res.ok ? (res.json() as Promise<{ users?: Person[] }>) : { users: [] },
      )
      .then((data) =>
        setPeople(
          [...(data.users ?? [])].sort((a, b) =>
            (a.name ?? '').localeCompare(b.name ?? ''),
          ),
        ),
      )
      .catch(() => setPeople([]));
  }, []);

  useEffect(() => {
    // Every filter change waits 250 ms, so typing in the search box sends one request.
    const timer = setTimeout(() => void fetchLogs(1), 250);
    return () => clearTimeout(timer);
  }, [fetchLogs]);

  const filtered =
    action !== ALL ||
    person !== ALL ||
    period !== ALL ||
    Boolean(search.trim());
  const first = (pagination.page - 1) * pagination.limit + 1;
  const last = Math.min(pagination.page * pagination.limit, pagination.total);

  return (
    <>
      <PageHeader
        title="Audit trail"
        description="Every question asked and every change made by a person, with who and when, for traceability."
      >
        <Button
          variant="outline"
          onClick={exportCsv}
          disabled={pagination.total === 0}
          title="Download every entry that matches the filters as CSV"
        >
          <Download className="mr-1.5 h-4 w-4" aria-hidden />
          Export CSV
        </Button>
      </PageHeader>
      <PageBody>
        <div className="flex flex-col gap-3 pb-8">
          <form
            onSubmit={(e) => e.preventDefault()}
            aria-label="Filter the audit trail"
          >
            <FilterBar>
              <SearchField
                label="Search details"
                placeholder="Search details"
                value={search}
                onChange={setSearch}
              />
              <Select value={person} onValueChange={setPerson}>
                <SelectTrigger className="h-8 w-48" aria-label="Person">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Everyone</SelectItem>
                  {people.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name ?? p.email ?? 'Unnamed account'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={action} onValueChange={setAction}>
                <SelectTrigger className="h-8 w-52" aria-label="Action">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All actions</SelectItem>
                  {ACTION_GROUPS.map((group) => (
                    <SelectGroup key={group.label}>
                      <SelectLabel>{group.label}</SelectLabel>
                      {Object.entries(group.actions).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={period}
                onValueChange={(v) => setPeriod(v as PeriodValue)}
              >
                <SelectTrigger className="h-8 w-40" aria-label="Period">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERIODS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {filtered ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setAction(ALL);
                    setPerson(ALL);
                    setPeriod(ALL);
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
              <p
                className="text-muted-foreground ml-auto text-sm tabular-nums"
                aria-live="polite"
              >
                {loading
                  ? ' '
                  : pagination.total === 0
                    ? 'No entries'
                    : `${first}–${last} of ${pagination.total} entries`}
              </p>
            </FilterBar>
          </form>

          <section
            className="bg-surface rounded-md border"
            aria-label="Audit trail entries"
          >
            <DataTable>
              <HeadRow>
                <SortTh
                  label={zone ? `Time (${zone})` : 'Time'}
                  direction={direction}
                  onSort={() =>
                    setDirection((d) => (d === 'desc' ? 'asc' : 'desc'))
                  }
                  className="w-52"
                />
                <Th className="w-56">Person</Th>
                <Th className="w-44">Action</Th>
                <Th>Details</Th>
              </HeadRow>
              <tbody>
                {loading ? (
                  <SpanRow colSpan={4}>
                    <div
                      className="grid gap-2"
                      role="status"
                      aria-busy="true"
                      aria-label="Loading the audit trail"
                    >
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <Skeleton key={i} className="h-6 w-full" />
                      ))}
                    </div>
                  </SpanRow>
                ) : loadError ? (
                  <SpanRow colSpan={4}>
                    <div
                      role="alert"
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="text-danger">{loadError}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void fetchLogs(pagination.page)}
                      >
                        Retry
                      </Button>
                    </div>
                  </SpanRow>
                ) : logs.length === 0 ? (
                  <SpanRow colSpan={4}>
                    <p className="text-muted-foreground py-6 text-center text-sm">
                      {filtered
                        ? 'No entry matches these filters.'
                        : 'Nothing has been recorded yet. Questions, uploads, edits and exports appear here.'}
                    </p>
                  </SpanRow>
                ) : (
                  logs.map((log) => (
                    <Tr key={log.id}>
                      <Td className="whitespace-nowrap tabular-nums">
                        <time
                          dateTime={log.created_at}
                          title={relative(log.created_at, now)}
                        >
                          {formatDateTime(log.created_at)}
                        </time>
                      </Td>
                      <Td>
                        <span className="block truncate">{log.user_name}</span>
                      </Td>
                      <Td>
                        <ActionCell action={log.action} />
                      </Td>
                      <Td className="text-muted-foreground">
                        <span
                          className="line-clamp-1"
                          title={
                            [log.query, log.document_title]
                              .filter(Boolean)
                              .join(' ') || undefined
                          }
                        >
                          <DetailsText text={log.query ?? ''} />
                          {log.document_title &&
                          !(log.query ?? '').includes(log.document_title) ? (
                            <span className="text-foreground">
                              {' '}
                              {log.document_title}
                            </span>
                          ) : null}
                        </span>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </DataTable>
          </section>

          {pagination.totalPages > 1 ? (
            <nav
              className="flex items-center justify-end gap-2"
              aria-label="Pages"
            >
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page <= 1 || loading}
                onClick={() => void fetchLogs(pagination.page - 1)}
              >
                <ChevronLeft className="mr-1 h-4 w-4" aria-hidden />
                Previous
              </Button>
              <span className="text-muted-foreground text-sm tabular-nums">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page >= pagination.totalPages || loading}
                onClick={() => void fetchLogs(pagination.page + 1)}
              >
                Next
                <ChevronRight className="ml-1 h-4 w-4" aria-hidden />
              </Button>
            </nav>
          ) : null}
        </div>
      </PageBody>
    </>
  );
}
