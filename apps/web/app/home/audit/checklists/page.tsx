'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';

import { ChevronRight, Download } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Label } from '@kit/ui/label';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';
import { Textarea } from '@kit/ui/textarea';
import { cn } from '@kit/ui/utils';

import { Breadcrumb } from '~/components/quality/breadcrumb';
import { formatDate } from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import pathsConfig from '~/config/paths.config';

/**
 * Procedure checklists: the local model drafts audit questions for a process
 * scope from the procedures the user may read (POST /api/qms/audit/checklist),
 * and an interview plan from a checklist (POST /api/qms/audit/plan). The
 * deterministic programme with clause checklists is on the parent page.
 */

interface ChecklistItem {
  clause?: string;
  requirement?: string;
  question?: string;
  expectedEvidence?: string;
  rawContent?: string;
}

interface AuditChecklist {
  id: string;
  standard: string;
  process_scope: string;
  content: ChecklistItem[] | string;
  source_document_ids: Array<{ documentId: string; title: string }> | string;
  created_at: string;
}

interface PlanItem {
  clause?: string;
  area?: string;
  questions?: string[];
  auditee?: string;
  samplingNote?: string;
  priority?: string;
  rawContent?: string;
}

interface AuditPlan {
  id: string;
  checklist_id: string;
  sampling_strategy: string;
  questions: PlanItem[] | string;
  created_at: string;
}

const STANDARDS = [
  { value: 'ISO9001', label: 'ISO 9001' },
  { value: 'IATF16949', label: 'IATF 16949' },
] as const;
const PRIORITY_STYLE: Record<string, string> = {
  high: 'text-ap-high',
  medium: 'text-ap-medium',
  low: 'text-muted-foreground',
};
const LIST_SKELETONS = 3;
/** How long an exported file's object URL lives before it is revoked. */
const DOWNLOAD_URL_LIFETIME_MS = 60_000;

function parseJson<T>(value: T | string): T | string {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as T;
  } catch {
    return value;
  }
}

const standardLabel = (code: string) =>
  STANDARDS.find((s) => s.value === code)?.label ?? code;

function ChecklistForm({ onCreated }: { onCreated: () => void }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [standard, setStandard] = useState<string>('ISO9001');
  const [scope, setScope] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!scope.trim()) return setError('Describe the process scope to audit.');
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch('/api/qms/audit/checklist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ standard, processScope: scope.trim() }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok)
          return setError(
            data.error ?? 'The checklist could not be generated. Try again.',
          );
        setScope('');
        onCreated();
      } catch {
        setError('Network error. Check your connection and try again.');
      }
    });
  }

  return (
    <Panel
      title="New checklist"
      description="The local model drafts questions from the procedures you can read. Review them before the audit."
    >
      <form
        onSubmit={submit}
        className="grid gap-3 p-4 md:grid-cols-[12rem_1fr_auto] md:items-end"
      >
        <div className="grid gap-1.5">
          <Label htmlFor="checklist-standard">Standard</Label>
          <select
            id="checklist-standard"
            value={standard}
            onChange={(e) => setStandard(e.target.value)}
            className="bg-background focus-visible:border-ring h-9 rounded-md border px-2 text-sm focus-visible:outline-none"
          >
            {STANDARDS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="checklist-scope">Process scope</Label>
          <Textarea
            id="checklist-scope"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            rows={1}
            placeholder="Final inspection and packaging of HSG-100 housings"
            className="min-h-9 text-sm"
            disabled={pending}
          />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? 'Drafting...' : 'Draft checklist'}
        </Button>
        {error ? (
          <p role="alert" className="text-danger text-sm md:col-span-3">
            {error}
          </p>
        ) : null}
        {pending ? (
          <p
            role="status"
            className="text-muted-foreground text-sm md:col-span-3"
          >
            Searching the procedures and drafting questions with the local
            model.
          </p>
        ) : null}
      </form>
    </Panel>
  );
}

async function download(body: object, filename: string): Promise<boolean> {
  const res = await fetch('/api/qms/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return false;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // Revoked later: some browsers cancel a download whose URL is revoked at once.
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
  return true;
}

function ChecklistRow({
  checklist,
  onPlanned,
}: {
  checklist: AuditChecklist;
  onPlanned: () => void;
}) {
  const [planning, startPlanning] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const parsed = parseJson<ChecklistItem[]>(checklist.content);
  const items = Array.isArray(parsed) ? parsed : [];
  const raw = typeof parsed === 'string' ? parsed : items[0]?.rawContent;
  const sources = parseJson<Array<{ title: string }>>(
    checklist.source_document_ids,
  );

  function plan() {
    setMessage(null);
    startPlanning(async () => {
      const res = await fetch('/api/qms/audit/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checklistId: checklist.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return setMessage(
          data.error ?? 'The interview plan could not be drafted.',
        );
      onPlanned();
    });
  }

  async function exportAs(format: 'docx' | 'pdf') {
    setMessage(null);
    const ok = await download(
      { type: 'checklist', id: checklist.id, format },
      `Checklist_${checklist.standard}_${checklist.process_scope.slice(0, 30)}.${format}`,
    );
    if (!ok) setMessage('The export failed. Try again.');
  }

  return (
    <li>
      <details className="group">
        <summary className="hover:bg-surface-sunken focus-visible:bg-surface-sunken flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm focus-visible:outline-none">
          <ChevronRight
            className="text-muted-foreground h-4 w-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            aria-hidden
          />
          <span className="text-muted-foreground w-20 shrink-0 text-xs">
            {standardLabel(checklist.standard)}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">
            {checklist.process_scope}
          </span>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {raw ? 'Unstructured' : `${items.length} questions`}
          </span>
          <span className="text-muted-foreground w-24 shrink-0 text-right text-xs tabular-nums">
            {formatDate(checklist.created_at.slice(0, 10))}
          </span>
        </summary>
        <div className="border-t px-4 py-3">
          {Array.isArray(sources) && sources.length > 0 ? (
            <p className="text-muted-foreground mb-3 text-xs">
              Drafted from: {sources.map((s) => s.title).join(', ')}
            </p>
          ) : null}
          {raw ? (
            <p className="text-sm whitespace-pre-wrap">{raw}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted-foreground border-b text-left text-xs">
                  <th scope="col" className="w-24 py-1.5 pr-4 font-medium">
                    Clause
                  </th>
                  <th scope="col" className="py-1.5 pr-4 font-medium">
                    Requirement
                  </th>
                  <th scope="col" className="py-1.5 pr-4 font-medium">
                    Question
                  </th>
                  <th
                    scope="col"
                    className="hidden py-1.5 font-medium md:table-cell"
                  >
                    Expected evidence
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => (
                  <tr key={i} className="border-b align-top last:border-b-0">
                    <td className="py-1.5 pr-4 text-xs tabular-nums">
                      {item.clause ?? '-'}
                    </td>
                    <td className="py-1.5 pr-4">{item.requirement ?? '-'}</td>
                    <td className="py-1.5 pr-4">{item.question ?? '-'}</td>
                    <td className="text-muted-foreground hidden py-1.5 md:table-cell">
                      {item.expectedEvidence ?? '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={plan}
              disabled={planning}
            >
              {planning ? 'Drafting plan...' : 'Draft interview plan'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => exportAs('docx')}>
              <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              Word
            </Button>
            <Button size="sm" variant="ghost" onClick={() => exportAs('pdf')}>
              <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              PDF
            </Button>
            {message ? (
              <span role="alert" className="text-danger text-xs">
                {message}
              </span>
            ) : null}
          </div>
        </div>
      </details>
    </li>
  );
}

function PlanRow({ plan }: { plan: AuditPlan }) {
  const parsed = parseJson<PlanItem[]>(plan.questions);
  const items = Array.isArray(parsed) ? parsed : [];
  const raw = typeof parsed === 'string' ? parsed : items[0]?.rawContent;
  return (
    <li>
      <details className="group">
        <summary className="hover:bg-surface-sunken focus-visible:bg-surface-sunken flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm focus-visible:outline-none">
          <ChevronRight
            className="text-muted-foreground h-4 w-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate font-medium">
            {plan.sampling_strategy}
          </span>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {raw ? 'Unstructured' : `${items.length} areas`}
          </span>
          <span className="text-muted-foreground w-24 shrink-0 text-right text-xs tabular-nums">
            {formatDate(plan.created_at.slice(0, 10))}
          </span>
        </summary>
        <div className="border-t px-4 py-3">
          {raw ? (
            <p className="text-sm whitespace-pre-wrap">{raw}</p>
          ) : (
            <ul className="divide-y">
              {items.map((item, i) => (
                <li key={i} className="py-2 text-sm">
                  <p className="flex items-baseline gap-2">
                    {item.clause ? (
                      <span className="text-xs tabular-nums">
                        {item.clause}
                      </span>
                    ) : null}
                    <span className="font-medium">{item.area ?? '-'}</span>
                    {item.priority ? (
                      <span
                        className={cn(
                          'ml-auto text-xs font-medium',
                          PRIORITY_STYLE[item.priority],
                        )}
                      >
                        {item.priority} priority
                      </span>
                    ) : null}
                  </p>
                  {item.questions?.length ? (
                    <ul className="text-muted-foreground mt-1 ml-4 list-disc">
                      {item.questions.map((q, qi) => (
                        <li key={qi}>{q}</li>
                      ))}
                    </ul>
                  ) : null}
                  {item.auditee ? (
                    <p className="text-muted-foreground mt-1 text-xs">
                      Auditee: {item.auditee}
                    </p>
                  ) : null}
                  {item.samplingNote ? (
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {item.samplingNote}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

export default function ProcedureChecklistsPage() {
  const [checklists, setChecklists] = useState<AuditChecklist[]>([]);
  const [plans, setPlans] = useState<AuditPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cl, pl] = await Promise.all([
        fetch('/api/qms/audit/checklist'),
        fetch('/api/qms/audit/plan'),
      ]);
      if (!cl.ok || !pl.ok) throw new Error('load failed');
      setChecklists(
        ((await cl.json()) as { checklists?: AuditChecklist[] }).checklists ??
          [],
      );
      setPlans(((await pl.json()) as { plans?: AuditPlan[] }).plans ?? []);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Procedure checklists"
        eyebrow={
          <Breadcrumb
            parents={[
              { label: 'Audit programme', href: pathsConfig.app.audit },
            ]}
            current="Procedure checklists"
          />
        }
        description="Audit questions drafted from your own procedures."
      />
      <PageBody>
        <div className="mb-8 flex flex-col gap-4">
          <ChecklistForm onCreated={load} />
          <Panel
            title={
              loading
                ? 'Checklists'
                : `${checklists.length} checklist${checklists.length === 1 ? '' : 's'}`
            }
          >
            {loading ? (
              <div
                className="flex flex-col gap-2 p-4"
                aria-label="Loading checklists"
              >
                {Array.from({ length: LIST_SKELETONS }, (_, i) => (
                  <Skeleton key={i} className="h-8 w-full" />
                ))}
              </div>
            ) : loadError ? (
              <div className="flex items-center justify-center gap-3 px-4 py-8 text-sm">
                <span className="text-danger">
                  The checklists could not be loaded.
                </span>
                <Button size="sm" variant="outline" onClick={load}>
                  Retry
                </Button>
              </div>
            ) : checklists.length === 0 ? (
              <PanelEmpty>
                No checklist yet. Draft one for the process you audit next.
              </PanelEmpty>
            ) : (
              <ul className="divide-y">
                {checklists.map((c) => (
                  <ChecklistRow key={c.id} checklist={c} onPlanned={load} />
                ))}
              </ul>
            )}
          </Panel>
          {plans.length > 0 ? (
            <Panel
              title={`${plans.length} interview plan${plans.length === 1 ? '' : 's'}`}
            >
              <ul className="divide-y">
                {plans.map((p) => (
                  <PlanRow key={p.id} plan={p} />
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </PageBody>
    </>
  );
}
