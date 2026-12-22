'use client';

import { useCallback, useEffect, useState } from 'react';

import { Trash2 } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

import { Tag } from '~/components/quality/pills';

interface Insight {
  id: string;
  recurring_finding: string;
  linked_documents: unknown;
  recommendation: string;
  created_at: string | null;
}

interface Scope {
  eightD: number;
  actions: number;
  pfmeaRows: number;
}

/** Older rows stored the list as a JSON string; newer rows store a JSON array. */
function linkedRecords(value: unknown): string[] {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

async function readError(res: Response, fallback: string) {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? fallback;
}

function InsightRow({ insight, onDeleted }: { insight: Insight; onDeleted: (id: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = linkedRecords(insight.linked_documents);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/qms/insights?id=${encodeURIComponent(insight.id)}`, { method: 'DELETE' });
      if (res.ok) return onDeleted(insight.id);
      setError(await readError(res, 'The insight could not be deleted.'));
    } catch {
      setError('The server could not be reached.');
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  }

  return (
    <li className="group grid gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-4">
        <h3 className="max-w-[100ch] text-sm leading-5 font-medium">{insight.recurring_finding}</h3>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-muted-foreground text-xs tabular-nums">{insight.created_at ? DATE.format(new Date(insight.created_at)) : ''}</span>
          {confirming ? (
            <>
              <Button size="sm" variant="destructive" className="h-7" disabled={deleting} onClick={() => void remove()}>
                {deleting ? 'Deleting...' : 'Delete'}
              </Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setConfirming(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button
              size="icon"
              variant="ghost"
              className="text-muted-foreground h-7 w-7 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={`Delete insight: ${insight.recurring_finding}`}
              onClick={() => setConfirming(true)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <p className="text-muted-foreground max-w-[100ch] text-sm leading-6">
        <span className="text-foreground font-medium">Recommendation. </span>
        {insight.recommendation}
      </p>
      {linked.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Supporting records">
          <span className="text-muted-foreground text-xs">{plural(linked.length, 'record')}:</span>
          {linked.map((label) => (
            <Tag key={label}>
              {label}
            </Tag>
          ))}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export default function InsightsPage() {
  const [insights, setInsights] = useState<Insight[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<{ scope: Scope; added: number; dropped: number } | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/qms/insights');
      if (!res.ok) return setLoadError(await readError(res, 'Insights could not be loaded.'));
      setInsights(((await res.json()) as { insights: Insight[] }).insights);
    } catch {
      setLoadError('The server could not be reached.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function draft() {
    setDrafting(true);
    setDraftError(null);
    try {
      const res = await fetch('/api/qms/insights', { method: 'POST' });
      if (!res.ok) return setDraftError(await readError(res, 'Insights could not be drafted.'));
      const data = (await res.json()) as { insights: Insight[]; scope: Scope; dropped: number };
      setLastRun({ scope: data.scope, added: data.insights.length, dropped: data.dropped });
      setInsights((current) => [...data.insights, ...(current ?? [])]);
    } catch {
      setDraftError('The server could not be reached.');
    } finally {
      setDrafting(false);
    }
  }

  const draftButton = (
    <Button size="sm" onClick={() => void draft()} disabled={drafting}>
      {drafting ? 'Reading records...' : 'Draft insights'}
    </Button>
  );

  return (
    <>
      <PageHeader title="Insights" description="Themes that recur across 8D reports, open actions and High-priority PFMEA rows. Each one cites at least two records.">
        {insights && insights.length > 0 ? draftButton : null}
      </PageHeader>
      <PageBody>
        <div className="grid max-w-5xl gap-3 pb-8">
          {draftError ? (
            <p role="alert" className="text-danger text-sm">
              {draftError}
            </p>
          ) : null}
          {lastRun ? (
            <p role="status" className="text-muted-foreground text-sm">
              Read {plural(lastRun.scope.eightD, '8D report')}, {plural(lastRun.scope.actions, 'open action')} and {plural(lastRun.scope.pfmeaRows, 'High-priority PFMEA row')}.{' '}
              {lastRun.added === 0 ? 'No theme was supported by two or more records.' : `${plural(lastRun.added, 'new insight')}.`}
              {lastRun.dropped > 0 ? ` ${plural(lastRun.dropped, 'theme')} without enough supporting records ${lastRun.dropped === 1 ? 'was' : 'were'} dropped.` : ''}
            </p>
          ) : null}

          {loadError ? (
            <div role="alert" className="grid gap-2">
              <p className="text-danger text-sm">{loadError}</p>
              <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void load()}>
                Retry
              </Button>
            </div>
          ) : insights === null ? (
            <div className="bg-surface grid gap-3 rounded-md border p-4" aria-busy="true" aria-label="Loading insights">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-5 w-1/2" />
            </div>
          ) : insights.length === 0 ? (
            <section className="bg-surface grid max-w-2xl justify-items-start gap-2 rounded-md border px-5 py-5">
              <h2 className="text-sm font-semibold">No insights yet</h2>
              <p className="text-muted-foreground text-sm">
                The local model reads the latest 8D reports, the open actions and the High-priority PFMEA rows, and proposes system-level changes for
                themes that appear in at least two of them. Nothing is changed until you act on an insight.
              </p>
              <div className="mt-1">{draftButton}</div>
            </section>
          ) : (
            <section className="bg-surface rounded-md border" aria-label="Insights">
              <ul className="divide-y">
                {insights.map((insight) => (
                  <InsightRow key={insight.id} insight={insight} onDeleted={(id) => setInsights((list) => (list ?? []).filter((i) => i.id !== id))} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </PageBody>
    </>
  );
}
