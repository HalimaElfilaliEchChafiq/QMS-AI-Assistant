'use client';

import { useCallback, useEffect, useState } from 'react';

import {
  AlertTriangle,
  ArrowDownUp,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Filter,
  Search,
  Shield,
  Upload,
  User,
  X,
} from 'lucide-react';

import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

// ─── Types ───────────────────────────────────────────────────────────────────
interface AuditLog {
  id: string;
  user_id: string | null;
  user_name: string;
  user_email: string | null;
  action: string;
  document_id: string | null;
  query: string | null;
  created_at: string;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// ─── Action badge colors ─────────────────────────────────────────────────────
const actionConfig: Record<
  string,
  { label: string; color: string; icon: typeof Shield }
> = {
  document_upload: {
    label: 'Upload',
    color: 'bg-success-subtle text-success  border-success/30',
    icon: Upload,
  },
  document_edit: {
    label: 'Edit',
    color: 'bg-info-subtle text-info  border-info/30',
    icon: FileText,
  },
  role_change: {
    label: 'Role change',
    color: 'bg-primary/10 text-primary  border-primary/30',
    icon: Shield,
  },
  search: {
    label: 'Search',
    color: 'bg-info-subtle text-info  border-info/30',
    icon: Search,
  },
  document_view: {
    label: 'View',
    color: 'bg-muted text-muted-foreground  border-border',
    icon: FileText,
  },
  export_document: {
    label: 'Export',
    color: 'bg-muted text-muted-foreground  border-border',
    icon: FileText,
  },
  chat_query: {
    label: 'Question',
    color: 'bg-info-subtle text-info  border-info/30',
    icon: Search,
  },
  ingestion: {
    label: 'Ingestion',
    color: 'bg-warning-subtle text-warning  border-warning/30',
    icon: Upload,
  },
};

function humaniseAction(action: string): string {
  const words = action.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function getActionConfig(action: string) {
  return (
    actionConfig[action] || {
      label: humaniseAction(action),
      color: 'bg-muted text-muted-foreground  border-border',
      icon: AlertTriangle,
    }
  );
}

function ActionBadge({ action }: { action: string }) {
  const config = getActionConfig(action);
  const Icon = config.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-xs font-medium ${config.color}`}
    >
      <Icon className="h-3 w-3" />
      {config.label}
    </span>
  );
}

// ─── Filter Panel ────────────────────────────────────────────────────────────
function FilterPanel({
  actionFilter,
  setActionFilter,
  fromDate,
  setFromDate,
  toDate,
  setToDate,
  onClose,
}: {
  actionFilter: string;
  setActionFilter: (v: string) => void;
  fromDate: string;
  setFromDate: (v: string) => void;
  toDate: string;
  setToDate: (v: string) => void;
  onClose: () => void;
}) {
  // The actions the API routes actually write to audit_logs.
  const actionOptions = [
    { value: '', label: 'All actions' },
    ...[
      'chat_query',
      'document_upload',
      'document_edit',
      'document_reindex',
      'export_document',
      'pfmea_generation',
      'audit_plan_generation',
      'checklist_generation',
      'verify_document',
      'insights_generation',
      'sharepoint_sync',
    ].map((value) => ({ value, label: getActionConfig(value).label })),
  ];

  return (
    <div className="border-border/60 bg-card rounded-md border p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Filter className="h-4 w-4" />
          Filters
        </h3>
        <button
          onClick={onClose}
          className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-lg p-1.5 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {/* Action type filter */}
        <div>
          <label className="text-muted-foreground mb-1.5 block text-xs font-medium">
            Action Type
          </label>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
          >
            {actionOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Date from */}
        <div>
          <label className="text-muted-foreground mb-1.5 block text-xs font-medium">
            From Date
          </label>
          <div className="relative">
            <Calendar className="text-muted-foreground absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border py-2 pr-3 pl-9 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
        </div>

        {/* Date to */}
        <div>
          <label className="text-muted-foreground mb-1.5 block text-xs font-medium">
            To Date
          </label>
          <div className="relative">
            <Calendar className="text-muted-foreground absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2" />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border py-2 pr-3 pl-9 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
        </div>
      </div>

      {/* Active filter indicator */}
      {(actionFilter || fromDate || toDate) && (
        <div className="mt-3 flex items-center gap-2">
          <span className="text-muted-foreground text-xs">Active:</span>
          {actionFilter && (
            <span className="bg-primary/10 text-primary inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
              {actionOptions.find((o) => o.value === actionFilter)?.label}
              <button
                onClick={() => setActionFilter('')}
                className="hover:text-destructive"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {fromDate && (
            <span className="bg-primary/10 text-primary inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
              From: {fromDate}
              <button
                onClick={() => setFromDate('')}
                className="hover:text-destructive"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {toDate && (
            <span className="bg-primary/10 text-primary inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
              To: {toDate}
              <button
                onClick={() => setToDate('')}
                className="hover:text-destructive"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          <button
            onClick={() => {
              setActionFilter('');
              setFromDate('');
              setToDate('');
            }}
            className="text-muted-foreground hover:text-foreground text-xs underline"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Main Page Component ─────────────────────────────────────────────────────
export default function AdminAuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Filters
  const [actionFilter, setActionFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const fetchLogs = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set('page', String(page));
        params.set('limit', '50');
        params.set('sort', sortDirection);

        if (actionFilter) params.set('action', actionFilter);
        if (fromDate) params.set('from', fromDate);
        if (toDate) params.set('to', toDate);
        if (searchQuery.trim()) params.set('search', searchQuery.trim());

        const res = await fetch(`/api/admin/audit?${params.toString()}`);
        const data = await res.json();

        if (res.ok) {
          setLogs(data.logs || []);
          setPagination(
            data.pagination || {
              page: 1,
              limit: 50,
              total: 0,
              totalPages: 0,
            },
          );
        }
      } catch {
        /* ignore */
      } finally {
        setLoading(false);
      }
    },
    [actionFilter, fromDate, toDate, searchQuery, sortDirection],
  );

  useEffect(() => {
    fetchLogs(1);
  }, [fetchLogs]);

  // Compute stats from current data
  const actionCounts = logs.reduce(
    (acc, log) => {
      acc[log.action] = (acc[log.action] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const formatTime = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const formatRelativeTime = (dateStr: string) => {
    const now = new Date();
    const d = new Date(dateStr);
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return formatDate(dateStr);
  };

  return (
    <>
      <PageHeader
        title="Audit trail"
        description="Every administrative action and question asked, for traceability."
      >
        <div className="flex items-center gap-2">
          <button
            onClick={() =>
              setSortDirection(sortDirection === 'desc' ? 'asc' : 'desc')
            }
            className="border-border/60 text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
          >
            <ArrowDownUp className="h-4 w-4" />
            {sortDirection === 'desc' ? 'Newest first' : 'Oldest first'}
          </button>
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              showFilters || actionFilter || fromDate || toDate
                ? 'bg-primary text-primary-foreground'
                : 'border-border/60 text-muted-foreground hover:bg-muted hover:text-foreground border'
            }`}
          >
            <Filter className="h-4 w-4" />
            Filters
            {(actionFilter || fromDate || toDate) && (
              <span className="bg-primary-foreground/20 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold">
                {[actionFilter, fromDate, toDate].filter(Boolean).length}
              </span>
            )}
          </button>
        </div>
      </PageHeader>
      <PageBody>
        <div className="mb-8 flex flex-col gap-4">
          {/* Filter panel */}
          {showFilters && (
            <FilterPanel
              actionFilter={actionFilter}
              setActionFilter={setActionFilter}
              fromDate={fromDate}
              setFromDate={setFromDate}
              toDate={toDate}
              setToDate={setToDate}
              onClose={() => setShowFilters(false)}
            />
          )}

          {/* Stats */}
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="border-border/40 bg-card/50 rounded-md border p-4">
              <p className="text-muted-foreground text-xs font-medium">
                Entries
              </p>
              <p className="mt-1 text-2xl font-bold">{pagination.total}</p>
            </div>
            {Object.entries(actionCounts)
              .slice(0, 3)
              .map(([action, count]) => {
                const config = getActionConfig(action);
                return (
                  <div
                    key={action}
                    className="border-border/40 bg-card/50 rounded-md border p-4"
                  >
                    <p className="text-muted-foreground text-xs font-medium">
                      {config.label}
                    </p>
                    <p className="mt-1 text-2xl font-bold">{count}</p>
                  </div>
                );
              })}
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search audit logs by description…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border py-2.5 pr-4 pl-10 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>

          {/* Audit logs table */}
          <div className="border-border/40 bg-card overflow-hidden rounded-md border">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-border/40 bg-muted/30 border-b">
                    <th className="px-4 py-3 text-left font-semibold">
                      <div className="flex items-center gap-1.5">
                        <Clock className="text-muted-foreground h-3.5 w-3.5" />
                        Timestamp
                      </div>
                    </th>
                    <th className="px-4 py-3 text-left font-semibold">
                      <div className="flex items-center gap-1.5">
                        <User className="text-muted-foreground h-3.5 w-3.5" />
                        User
                      </div>
                    </th>
                    <th className="px-4 py-3 text-left font-semibold">
                      Action
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold lg:table-cell">
                      Details
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold md:table-cell">
                      Document
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-4">
                        <div
                          className="flex flex-col gap-2"
                          aria-label="Loading"
                        >
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-6 w-4/5" />
                        </div>
                      </td>
                    </tr>
                  ) : logs.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="text-muted-foreground px-4 py-12 text-center"
                      >
                        <Shield className="mx-auto h-8 w-8 opacity-40" />
                        <p className="mt-2 font-medium">No audit logs found</p>
                        <p className="text-xs">
                          {actionFilter || fromDate || toDate || searchQuery
                            ? 'Try adjusting your filters.'
                            : 'Logs will appear here as actions are performed.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => (
                      <tr
                        key={log.id}
                        className="border-border/20 hover:bg-muted/20 border-b transition-colors"
                      >
                        {/* Timestamp */}
                        <td className="px-4 py-3">
                          <div className="flex flex-col">
                            <span className="text-xs font-medium">
                              {formatRelativeTime(log.created_at)}
                            </span>
                            <span className="text-muted-foreground text-[11px]">
                              {formatDate(log.created_at)}{' '}
                              {formatTime(log.created_at)}
                            </span>
                          </div>
                        </td>

                        {/* User */}
                        <td className="px-4 py-3">
                          <div className="flex flex-col">
                            <span className="font-medium">{log.user_name}</span>
                            {log.user_email && (
                              <span className="text-muted-foreground text-xs">
                                {log.user_email}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Action */}
                        <td className="px-4 py-3">
                          <ActionBadge action={log.action} />
                        </td>

                        {/* Details / Query */}
                        <td className="text-muted-foreground hidden max-w-xs truncate px-4 py-3 lg:table-cell">
                          {log.query || '—'}
                        </td>

                        {/* Document ID */}
                        <td className="hidden px-4 py-3 md:table-cell">
                          {log.document_id ? (
                            <span className="bg-muted rounded px-2 py-0.5 font-mono text-[11px]">
                              {log.document_id.slice(0, 8)}…
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          {pagination.totalPages > 1 && (
            <div className="border-border/40 bg-card/50 flex items-center justify-between rounded-md border px-4 py-3">
              <p className="text-muted-foreground text-sm">
                Showing{' '}
                <span className="text-foreground font-medium">
                  {(pagination.page - 1) * pagination.limit + 1}
                </span>
                –
                <span className="text-foreground font-medium">
                  {Math.min(
                    pagination.page * pagination.limit,
                    pagination.total,
                  )}
                </span>{' '}
                of{' '}
                <span className="text-foreground font-medium">
                  {pagination.total}
                </span>{' '}
                logs
              </p>
              <div className="flex items-center gap-2">
                <button
                  disabled={pagination.page <= 1}
                  onClick={() => fetchLogs(pagination.page - 1)}
                  className="border-border/60 text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </button>
                <span className="min-w-[3rem] text-center text-sm font-medium">
                  {pagination.page} / {pagination.totalPages}
                </span>
                <button
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => fetchLogs(pagination.page + 1)}
                  className="border-border/60 text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </PageBody>
    </>
  );
}
