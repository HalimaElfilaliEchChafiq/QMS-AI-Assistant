'use client';

import { useCallback, useEffect, useState } from 'react';

import Link from 'next/link';

import { ArrowUpRight, FileSearch, Trash2 } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';
import { cn } from '@kit/ui/utils';

import { formatDate } from '~/components/quality/format';
import pathsConfig from '~/config/paths.config';
import {
  MAX_PLANNED_SHOWN,
  type RecordKind,
  countWord,
  describeRecords,
  eventsBehind,
  groupByDay,
  parseRecordLabel,
  plannedActions,
  plannedSource,
  repeatedAction,
  runVerdict,
  sentence,
  splitEightDReferences,
  storedRecords,
} from '~/lib/insight-records';

/** Model text with every 8D reference kept on one line ("8D-2026-" must not wrap). */
function ProseWithIds({ text }: { text: string }) {
  return splitEightDReferences(text).map((segment, i) =>
    segment.kind === 'text' ? (
      segment.text
    ) : (
      <span key={i} className="whitespace-nowrap">
        {segment.reference}
      </span>
    ),
  );
}

interface Insight {
  id: string;
  theme: string | null;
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

function plural(n: number, one: string, many = `${one}s`) {
  return `${countWord(n)} ${n === 1 ? one : many}`;
}

async function readError(res: Response, fallback: string) {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? fallback;
}

function InsightRow({
  insight,
  onDeleted,
}: {
  insight: Insight;
  onDeleted: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const records = storedRecords(insight.linked_documents);
  const linked = records.map((r) => r.label);
  const restates = repeatedAction(insight.recommendation, linked);
  const events = eventsBehind(linked);
  // An action the recommendation already quotes is not listed twice.
  const planned = plannedActions(records).filter(
    (p) => !insight.recommendation.includes(p.title),
  );
  const plannedShown = planned.slice(0, MAX_PLANNED_SHOWN);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/qms/insights?id=${encodeURIComponent(insight.id)}`,
        { method: 'DELETE' },
      );
      if (res.ok) return onDeleted(insight.id);
      setError(await readError(res, 'The insight could not be deleted.'));
    } catch {
      setError('The server could not be reached.');
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  }

  // Rows drafted before themes existed show their finding as the headline.
  const headline = insight.theme ?? insight.recurring_finding;
  const detail = insight.theme ? insight.recurring_finding : null;

  return (
    <li className="group grid gap-x-8 gap-y-3 px-4 py-4 xl:grid-cols-[22.5rem_minmax(0,1fr)]">
      <div className="grid content-start gap-1.5">
        <h3 className="text-foreground text-base leading-6 font-semibold text-pretty">
          {headline}
        </h3>
        {detail ? (
          <p className="text-muted-foreground text-sm leading-6">
            <ProseWithIds text={detail} />
          </p>
        ) : null}
      </div>
      <div className="grid content-start gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <p className="text-muted-foreground text-xs">
              <span className="font-medium">Recommendation</span>
              {' \u00b7 written by the model'}
            </p>
            <p className="max-w-[100ch] text-sm leading-6">
              <ProseWithIds text={insight.recommendation} />
            </p>
            {restates && !insight.recommendation.includes(restates) ? (
              <p className="text-muted-foreground text-xs">
                Already an open action: {restates}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {confirming ? (
              <>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={deleting}
                  onClick={() => void remove()}
                >
                  {deleting ? 'Deleting...' : 'Delete'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(false)}
                >
                  Keep
                </Button>
              </>
            ) : (
              <Button
                size="icon"
                variant="ghost"
                className="text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                aria-label={`Delete insight: ${headline}`}
                onClick={() => setConfirming(true)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </Button>
            )}
          </div>
        </div>
        {linked.length > 0 ? (
          <div className="grid gap-1.5">
            <p className="text-muted-foreground text-xs">
              Supported by {describeRecords(linked)}
              {events.length === 1
                ? `, all from one event (${events[0]}): a lesson to read across rather than a recurring trend`
                : events.length === 0
                  ? ', with no complaint behind it yet: a risk to act on before it occurs'
                  : null}
            </p>
            <ul
              // One record per line, so the type labels line up.
              className="flex flex-col items-start gap-1"
              aria-label="Supporting records"
            >
              {records.map((record, i) => (
                <RecordChip
                  key={`${i}:${record.label}`}
                  label={record.label}
                  pfmeaId={record.pfmeaId}
                />
              ))}
            </ul>
          </div>
        ) : null}
        {plannedShown.length > 0 ? (
          <div className="grid gap-1">
            <p className="text-muted-foreground text-xs font-medium">
              Other actions already planned for these records
            </p>
            <ul className="grid gap-0.5 text-sm leading-6">
              {plannedShown.map((p) => (
                <li key={p.title} className="text-pretty">
                  {p.title}
                  <span className="text-muted-foreground">{' \u00b7 '}</span>
                  <PlannedSource
                    label={p.label}
                    pfmeaId={records.find((r) => r.label === p.label)?.pfmeaId}
                  />
                </li>
              ))}
            </ul>
            {planned.length > plannedShown.length ? (
              <p className="text-muted-foreground text-xs">
                {planned.length - plannedShown.length} more in the records
              </p>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}

const KIND_LABEL: Record<RecordKind, string> = {
  '8D': '8D',
  Action: 'Action',
  PFMEA: 'PFMEA',
};

/**
 * Where a record chip leads: the 8D by reference, the PFMEA by its stored id
 * (by process for insights saved before ids were stored), an action to the
 * cockpit's full action list.
 */
function recordHref(
  kind: RecordKind | null,
  text: string,
  pfmeaId?: string,
): string | null {
  if (kind === '8D')
    return `${pathsConfig.app.eightD}/by-reference/${encodeURIComponent(text)}`;
  if (kind === 'Action') return `${pathsConfig.app.home}?actions=all`;
  if (kind === 'PFMEA') {
    if (pfmeaId) return `${pathsConfig.app.pfmea}/${pfmeaId}`;
    // "HSG-100 housing line, OP 20 Boring": the process comes before the step.
    const process = text.split(', ')[0]?.trim();
    return process
      ? `${pathsConfig.app.pfmea}/by-process/${encodeURIComponent(process)}`
      : null;
  }
  return null;
}

/** The record that plans an action, linked as its chip above is. */
function PlannedSource({
  label,
  pfmeaId,
}: {
  label: string;
  pfmeaId?: string;
}) {
  const { kind, text } = parseRecordLabel(label);
  const href = recordHref(kind, text, pfmeaId);
  const name = plannedSource(label);
  return href ? (
    <Link
      href={href}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded-sm underline-offset-2 hover:underline focus-visible:ring-1 focus-visible:outline-none"
    >
      {name}
    </Link>
  ) : (
    <span className="text-muted-foreground">{name}</span>
  );
}

function RecordChip({ label, pfmeaId }: { label: string; pfmeaId?: string }) {
  const { kind, text } = parseRecordLabel(label);
  const href = recordHref(kind, text, pfmeaId);
  const body = (
    <>
      {kind && kind !== '8D' ? (
        <span className="text-muted-foreground font-medium">
          {KIND_LABEL[kind]}
        </span>
      ) : null}
      <span
        // The whole name shows, wrapping to a second line if needed: the
        // failure mode at its end is the evidence.
        className={kind === '8D' ? 'font-medium' : 'text-pretty'}
      >
        {text}
      </span>
    </>
  );
  const chip =
    'bg-muted inline-flex min-h-6 max-w-[36rem] items-start gap-1.5 rounded-sm px-2 py-1 text-xs leading-4';
  return (
    <li className="max-w-full">
      {href ? (
        <Link
          href={href}
          className={cn(
            chip,
            'hover:bg-accent focus-visible:ring-ring underline-offset-2 hover:underline focus-visible:ring-1 focus-visible:outline-none',
          )}
        >
          {body}
          <ArrowUpRight
            className="text-muted-foreground mt-0.5 h-3 w-3 shrink-0"
            aria-hidden
          />
        </Link>
      ) : (
        <span className={chip}>{body}</span>
      )}
    </li>
  );
}

export default function InsightsPage() {
  const [insights, setInsights] = useState<Insight[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<{
    scope: Scope;
    added: number;
    dropped: number;
    verdict: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/qms/insights');
      if (!res.ok)
        return setLoadError(
          await readError(res, 'Insights could not be loaded.'),
        );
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
      if (!res.ok)
        return setDraftError(
          await readError(res, 'Insights could not be drafted.'),
        );
      const data = (await res.json()) as {
        insights: Insight[];
        scope: Scope;
        dropped: number;
      };
      setLastRun({
        scope: data.scope,
        added: data.insights.length,
        dropped: data.dropped,
        verdict: runVerdict(data.insights, data.scope.eightD),
      });
      setInsights((current) => [...data.insights, ...(current ?? [])]);
    } catch {
      setDraftError('The server could not be reached.');
    } finally {
      setDrafting(false);
    }
  }

  const draftButton = (
    <Button size="sm" onClick={() => void draft()} disabled={drafting}>
      <FileSearch className="mr-1.5 h-4 w-4" aria-hidden />
      {drafting
        ? 'Reading records...'
        : insights && insights.length > 0
          ? 'Redraft insights'
          : 'Draft insights'}
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Insights"
        description="Themes shared by at least two records: 8D reports, open actions and the AP High PFMEA rows that anticipated them. The wording is the model's: check each recommendation against its records before acting."
      >
        {insights && insights.length > 0 ? draftButton : null}
      </PageHeader>
      <PageBody>
        <div className="grid gap-3 pb-8">
          {draftError ? (
            <p role="alert" className="text-danger text-sm">
              {draftError}
            </p>
          ) : null}
          {lastRun ? (
            <div
              role="status"
              className="bg-surface-sunken text-muted-foreground grid gap-0.5 rounded-md border px-3 py-2 text-xs"
            >
              <p className="text-foreground text-sm font-medium">
                {lastRun.verdict}
              </p>
              <p>
                Drafted by the model today from{' '}
                {plural(lastRun.scope.eightD, '8D report')},{' '}
                {plural(lastRun.scope.actions, 'open action')} and{' '}
                {plural(lastRun.scope.pfmeaRows, 'AP High PFMEA row')}.
                {lastRun.dropped > 0
                  ? ` ${sentence(`${plural(lastRun.dropped, 'theme')} without enough supporting records ${lastRun.dropped === 1 ? 'was' : 'were'} dropped.`)}`
                  : ''}
              </p>
            </div>
          ) : null}

          {loadError ? (
            <div role="alert" className="grid gap-2">
              <p className="text-danger text-sm">{loadError}</p>
              <Button
                size="sm"
                variant="outline"
                className="justify-self-start"
                onClick={() => void load()}
              >
                Retry
              </Button>
            </div>
          ) : insights === null ? (
            <div
              className="bg-surface grid gap-3 rounded-md border p-4"
              role="status"
              aria-busy="true"
              aria-label="Loading insights"
            >
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-5 w-1/2" />
            </div>
          ) : insights.length === 0 ? (
            <section className="bg-surface grid max-w-2xl justify-items-start gap-2 rounded-md border px-5 py-5">
              <h2 className="text-sm font-semibold">No insights yet</h2>
              <p className="text-muted-foreground text-sm">
                The local model reads the latest 8D reports, the open actions
                and the AP High PFMEA rows, and proposes system-level changes
                for themes that appear in at least two of them. Nothing is
                changed until you act on an insight.
              </p>
              <div className="mt-1">{draftButton}</div>
            </section>
          ) : (
            <div className="grid gap-5">
              {groupByDay(insights).map((group, index) => (
                <section
                  key={group.day ?? 'undated'}
                  className="grid gap-2"
                  aria-label={
                    group.day
                      ? `Drafted ${formatDate(group.day)}`
                      : 'Undated insights'
                  }
                >
                  {/* The run notice above already dates the newest group. */}
                  <h2
                    className={cn(
                      'text-muted-foreground text-xs font-medium',
                      lastRun && lastRun.added > 0 && index === 0 && 'sr-only',
                    )}
                  >
                    {group.day
                      ? `Drafted by the model on ${formatDate(group.day)}`
                      : 'Undated'}
                  </h2>
                  <ul className="bg-surface divide-y rounded-md border">
                    {group.items.map((insight) => (
                      <InsightRow
                        key={insight.id}
                        insight={insight}
                        onDeleted={(id) =>
                          setInsights((list) =>
                            (list ?? []).filter((i) => i.id !== id),
                          )
                        }
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </PageBody>
    </>
  );
}
