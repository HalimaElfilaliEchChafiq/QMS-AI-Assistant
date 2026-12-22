'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';

import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  FileText,
  Lightbulb,
  Loader2,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';

import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

// ─── Types ───────────────────────────────────────────────────────────────────
interface Insight {
  id: string;
  recurring_finding: string;
  linked_documents: string[] | string;
  recommendation: string;
  created_at: string;
}

interface AnalysisScope {
  checklists: number;
  plans: number;
  pfmeaReports: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function parseLinkedDocs(val: unknown): string[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

// ─── Insight Card ────────────────────────────────────────────────────────────
function InsightCard({
  insight,
  index,
  onDelete,
}: {
  insight: Insight;
  index: number;
  onDelete: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const linkedDocs = parseLinkedDocs(insight.linked_documents);

  const severityColor =
    index < 2
      ? '  border-danger/30'
      : index < 5
        ? '  border-warning/30'
        : '  border-success/30';

  const severityIcon =
    index < 2 ? (
      <AlertTriangle className="text-danger h-4 w-4" />
    ) : index < 5 ? (
      <TrendingUp className="text-warning h-4 w-4" />
    ) : (
      <Lightbulb className="text-success h-4 w-4" />
    );

  const handleDelete = async () => {
    if (!confirm('Delete this insight permanently?')) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/qms/insights?id=${insight.id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        onDelete(insight.id);
      }
    } catch {
      /* ignore */
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className={`bg-surface rounded-md border ${severityColor}`}>
      <div className="flex items-start justify-between gap-3 px-5 py-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="bg-card/80 mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
            {severityIcon}
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="leading-snug font-semibold">
              {insight.recurring_finding}
            </h4>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {new Date(insight.created_at).toLocaleString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
              {linkedDocs.length > 0 && (
                <span> · {linkedDocs.length} linked document(s)</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleDelete}
            disabled={deleting}
            title="Delete insight"
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive rounded-lg p-1.5 transition-colors"
          >
            {deleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-lg p-1.5 transition-colors"
          >
            {expanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-border/20 space-y-4 border-t px-5 py-4">
          {/* Linked Documents */}
          {linkedDocs.length > 0 && (
            <div>
              <p className="text-muted-foreground mb-1.5 text-xs font-semibold">
                Linked Documents / Areas
              </p>
              <div className="flex flex-wrap gap-2">
                {linkedDocs.map((doc, i) => (
                  <span
                    key={i}
                    className="border-primary/20 bg-primary/5 text-primary inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium"
                  >
                    <FileText className="h-3 w-3" />
                    {doc}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Recommendation */}
          <div>
            <p className="text-muted-foreground mb-1.5 text-xs font-semibold">
              Recommendation
            </p>
            <div className="border-border/30 bg-card/60 rounded-lg border px-4 py-3">
              <p className="text-sm leading-relaxed whitespace-pre-wrap">
                {insight.recommendation}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Summary Cards ───────────────────────────────────────────────────────────
function ScopeCard({
  label,
  count,
  icon,
  color,
}: {
  label: string;
  count: number;
  icon: React.ReactNode;
  color: string;
}) {
  return (
    <div className={`bg-surface rounded-md border p-4 ${color}`}>
      <div className="flex items-center gap-3">
        <div className="bg-card/80 flex h-10 w-10 items-center justify-center rounded-lg">
          {icon}
        </div>
        <div>
          <p className="text-2xl font-bold">{count}</p>
          <p className="text-muted-foreground text-xs">{label}</p>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────
export default function InsightsPage() {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, startGeneration] = useTransition();
  const [genError, setGenError] = useState<string | null>(null);
  const [lastScope, setLastScope] = useState<AnalysisScope | null>(null);

  const fetchInsights = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/qms/insights');
      const data = await res.json();
      if (res.ok) {
        setInsights(data.insights || []);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchInsights();
  }, [fetchInsights]);

  const handleGenerate = () => {
    setGenError(null);
    startGeneration(async () => {
      try {
        const res = await fetch('/api/qms/insights', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const data = await res.json();

        if (data.success === false && data.message) {
          setGenError(data.message);
          return;
        }
        if (!res.ok) {
          setGenError(data.error || 'Generation failed');
          return;
        }

        if (data.analysisScope) {
          setLastScope(data.analysisScope);
        }

        fetchInsights();
      } catch {
        setGenError('Network error — please try again');
      }
    });
  };

  const handleDelete = (id: string) => {
    setInsights((prev) => prev.filter((ins) => ins.id !== id));
  };

  return (
    <>
      <PageHeader
        title="Insights"
        description="Recurring themes in audit findings and questions, drafted by the local model for review."
      >
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50"
        >
          {generating ? 'Drafting insights...' : 'Draft insights'}
        </button>
      </PageHeader>
      <PageBody>
        <div className="mb-8 flex flex-col gap-4">
          {/* Error message */}
          {genError && (
            <div className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-md px-5 py-4 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{genError}</span>
            </div>
          )}

          {/* Last analysis scope */}
          {lastScope && (
            <div className="grid gap-3 sm:grid-cols-3">
              <ScopeCard
                label="Checklists Analyzed"
                count={lastScope.checklists}
                icon={<BarChart3 className="text-info h-5 w-5" />}
                color="  border-info/30"
              />
              <ScopeCard
                label="Audit Plans Analyzed"
                count={lastScope.plans}
                icon={<FileText className="text-info h-5 w-5" />}
                color="  border-info/30"
              />
              <ScopeCard
                label="PFMEA Reports Analyzed"
                count={lastScope.pfmeaReports}
                icon={<TrendingUp className="text-primary h-5 w-5" />}
                color="  border-primary/30"
              />
            </div>
          )}

          {/* Insights list */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                Improvement insights
                {!loading && (
                  <span className="text-muted-foreground ml-2 text-sm font-normal">
                    ({insights.length})
                  </span>
                )}
              </h2>
              {!loading && insights.length > 0 && (
                <button
                  onClick={fetchInsights}
                  className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </button>
              )}
            </div>

            {loading ? (
              <div
                className="flex flex-col gap-3"
                aria-label="Loading insights"
              >
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : insights.length === 0 ? (
              <div className="border-border/60 bg-muted/20 rounded-md border border-dashed py-16 text-center">
                <Lightbulb
                  className="text-muted-foreground mx-auto h-8 w-8"
                  aria-hidden
                />
                <p className="mt-3 text-sm font-medium">No insights yet</p>
                <p className="text-muted-foreground mt-1 text-sm">
                  Select &quot;Draft insights&quot; to have the local model
                  summarise recurring themes for your review.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {insights.map((insight, i) => (
                  <InsightCard
                    key={insight.id}
                    insight={insight}
                    index={i}
                    onDelete={handleDelete}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </PageBody>
    </>
  );
}
