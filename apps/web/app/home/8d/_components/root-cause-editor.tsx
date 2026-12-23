'use client';

import { useEffect, useState } from 'react';

import { createPortal } from 'react-dom';

import { ArrowDown, ChevronRight, PenLine, Plus, X } from 'lucide-react';

import {
  type EightDReport,
  type FiveWhy,
  ISHIKAWA_CATEGORIES,
  ISHIKAWA_LABELS,
  type Ishikawa,
  MAX_WHYS,
  MIN_WHYS,
  type RootCauseAnalysis,
} from '@kit/quality/eight-d';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/utils';

import {
  InlineTextField,
  RowList,
  TextAreaField,
  TextField,
} from './form-bits';
import { IshikawaDiagram } from './ishikawa-diagram';

type D4 = NonNullable<EightDReport['d4RootCause']>;

function emptyChain(problem: string): FiveWhy {
  return {
    problem,
    steps: Array.from({ length: MIN_WHYS }, () => ({ why: '', because: '' })),
  };
}

function emptyAnalysis(report: EightDReport): D4 {
  const problem = report.d2Problem.what || report.complaint.part;
  return {
    occurrence: emptyChain(problem),
    escape: emptyChain(`Why was "${problem}" not detected?`),
    ishikawa: {
      effect: problem,
      causes: Object.fromEntries(
        ISHIKAWA_CATEGORIES.map((c) => [c, []]),
      ) as unknown as Ishikawa['causes'],
    },
    verifiedBy: '',
  };
}

function WhyChain({
  title,
  chain,
  onChange,
  disabled,
}: {
  title: string;
  chain: FiveWhy;
  onChange: (c: FiveWhy) => void;
  disabled: boolean;
}) {
  const last = chain.steps.length - 1;
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-sm font-semibold">{title}</h4>
      <TextField
        label="Starting point"
        value={chain.problem}
        onChange={(problem) => onChange({ ...chain, problem })}
        disabled={disabled}
      />
      <ol className="mt-1 grid">
        {chain.steps.map((step, i) => (
          // Steps are positional (Why 1, Why 2...): the index is their identity.
          <li key={i}>
            <ArrowDown
              className="text-muted-foreground mx-auto my-0.5 h-3.5 w-3.5"
              aria-hidden
            />
            <div
              className={cn(
                'group/why relative rounded-md border px-3 py-2.5',
                // The root cause is the result of the chain: a left rule and its own label.
                i === last && 'border-l-foreground border-l-2',
              )}
            >
              {!disabled && chain.steps.length > MIN_WHYS ? (
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...chain,
                      steps: chain.steps.filter((_, k) => k !== i),
                    })
                  }
                  aria-label={`Remove why ${i + 1}`}
                  className="text-muted-foreground hover:text-danger focus-visible:ring-ring absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-sm opacity-0 group-focus-within/why:opacity-100 group-hover/why:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none pointer-coarse:opacity-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              ) : null}
              <div className="grid grid-cols-[5.5rem_1fr] items-baseline gap-x-3 gap-y-1.5">
                <InlineTextField
                  label={`Why ${i + 1}`}
                  value={step.why}
                  placeholder="Why...?"
                  onChange={(why) =>
                    onChange({
                      ...chain,
                      steps: chain.steps.map((s, k) =>
                        k === i ? { ...s, why } : s,
                      ),
                    })
                  }
                  disabled={disabled}
                />
                <InlineTextField
                  label={i === last ? 'Root cause' : 'Because'}
                  strong={i === last}
                  srSuffix={`(why ${i + 1})`}
                  value={step.because}
                  onChange={(because) =>
                    onChange({
                      ...chain,
                      steps: chain.steps.map((s, k) =>
                        k === i ? { ...s, because } : s,
                      ),
                    })
                  }
                  disabled={disabled}
                />
              </div>
            </div>
          </li>
        ))}
      </ol>
      {!disabled ? (
        <div className="mt-2 flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={chain.steps.length >= MAX_WHYS}
            onClick={() =>
              onChange({
                ...chain,
                steps: [...chain.steps, { why: '', because: '' }],
              })
            }
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            Add a why
          </Button>
        </div>
      ) : null}
    </div>
  );
}

interface DraftResponse {
  analysis?: RootCauseAnalysis;
  references?: Array<{ title: string }>;
  /** The report's criticality after the draft, when its references raised it. */
  criticality?: 'low' | 'medium' | 'high' | null;
  /** The report's updated_at after the draft: raising the criticality moves it. */
  updatedAt?: string | null;
  error?: string;
}

const CRITICALITY_WORD = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
} as const;

/** Id of the slot in the discipline header where the D4 draft action is rendered. */
export const DISCIPLINE_ACTIONS_ID = 'discipline-actions';

export function RootCauseEditor({
  reportId,
  updatedAt,
  report,
  onChange,
  onUpdatedAt,
  disabled,
}: {
  reportId: string;
  /** updated_at of the version open in the editor. */
  updatedAt: string;
  report: EightDReport;
  onChange: (d4: D4 | null) => void;
  /** Called with the report's new updated_at, so the next save is not refused as stale. */
  onUpdatedAt: (updatedAt: string) => void;
  disabled: boolean;
}) {
  const [drafting, setDrafting] = useState(false);
  const [confirmRedraft, setConfirmRedraft] = useState(false);
  // The header slot exists only in the browser, after the discipline section has mounted.
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setActionSlot(document.getElementById(DISCIPLINE_ACTIONS_ID));
  }, []);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [references, setReferences] = useState<string[]>([]);
  const [raisedTo, setRaisedTo] = useState<DraftResponse['criticality']>(null);
  const d4 = report.d4RootCause;
  // The cause editor starts folded when the diagram already shows causes.
  const [causesOpen, setCausesOpen] = useState(
    () =>
      !d4 ||
      ISHIKAWA_CATEGORIES.every((c) => d4.ishikawa.causes[c].length === 0),
  );

  async function draft() {
    if (
      d4 &&
      !window.confirm(
        'Replace both 5-Why chains and the Ishikawa diagram with a new draft? Your edits to them will be lost.',
      )
    )
      return;
    setDrafting(true);
    setDraftError(null);
    try {
      const response = await fetch('/api/qms/8d/root-cause', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          part: report.complaint.part,
          problem: report.d2Problem.what || report.complaint.part,
          where: report.d2Problem.where || undefined,
          howDetected: report.d2Problem.howDetected || undefined,
          reportId,
          expectedUpdatedAt: updatedAt,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as DraftResponse;
      if (!response.ok || !body.analysis) {
        setDraftError(body.error ?? 'The draft failed. Try again.');
        return;
      }
      if (body.updatedAt) onUpdatedAt(body.updatedAt);
      onChange({ ...body.analysis, verifiedBy: d4?.verifiedBy ?? '' });
      setReferences((body.references ?? []).map((r) => r.title));
      setRaisedTo(
        body.criticality && body.criticality !== 'low'
          ? body.criticality
          : null,
      );
    } catch {
      setDraftError(
        'The server could not be reached. Check your connection and try again.',
      );
    } finally {
      setDrafting(false);
    }
  }

  // A redraft replaces reviewed, possibly verified analysis: it asks first.
  const draftButton = disabled ? null : confirmRedraft ? (
    <span className="flex items-center gap-2">
      <span className="text-muted-foreground text-sm">
        Replace the current analysis?
      </span>
      <Button
        type="button"
        size="sm"
        onClick={() => {
          setConfirmRedraft(false);
          void draft();
        }}
      >
        Replace analysis
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setConfirmRedraft(false)}
      >
        Keep
      </Button>
    </span>
  ) : (
    <Button
      type="button"
      variant={d4 ? 'outline' : 'default'}
      size="sm"
      onClick={d4 ? () => setConfirmRedraft(true) : draft}
      disabled={drafting}
    >
      <PenLine className="mr-1.5 h-4 w-4" aria-hidden />
      {drafting
        ? 'Drafting from your documents...'
        : d4
          ? 'Redraft with the model'
          : 'Draft with the model'}
    </Button>
  );

  if (!d4) {
    return (
      <div className="grid justify-items-start gap-3">
        <p className="text-muted-foreground max-w-prose text-sm">
          {disabled
            ? 'No root-cause analysis has been recorded yet.'
            : 'Analyse why the defect occurred and why it escaped detection, with a 5-Why chain for each and an Ishikawa diagram of candidate causes. The model can draft a first version from your procedures; you review and edit every line.'}
        </p>
        <div className="flex gap-2">
          {draftButton}
          {!disabled ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange(emptyAnalysis(report))}
            >
              Start without a draft
            </Button>
          ) : null}
        </div>
        {draftError ? (
          <p role="alert" className="text-danger text-sm">
            {draftError}
          </p>
        ) : null}
      </div>
    );
  }

  const setIshikawa = (ishikawa: Ishikawa) => onChange({ ...d4, ishikawa });
  const causeCount = ISHIKAWA_CATEGORIES.reduce(
    (n, c) => n + d4.ishikawa.causes[c].length,
    0,
  );

  return (
    <div className="grid gap-6">
      {/* The toolbar holds only editing controls and notices: absent in read mode. */}
      {draftButton && actionSlot ? createPortal(draftButton, actionSlot) : null}
      {references.length || draftError ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          {references.length ? (
            <p className="text-muted-foreground max-w-prose text-xs">
              Draft based on: {references.join('; ')}. Review every line before
              saving.
              {raisedTo
                ? ` The draft uses ${CRITICALITY_WORD[raisedTo]}-criticality documents, so only readers with ${CRITICALITY_WORD[raisedTo]} clearance can open this report.`
                : null}
            </p>
          ) : null}
          {draftError ? (
            <p role="alert" className="text-danger text-sm">
              {draftError}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <WhyChain
          title="Occurrence: why did it happen?"
          chain={d4.occurrence}
          onChange={(occurrence) => onChange({ ...d4, occurrence })}
          disabled={disabled}
        />
        <WhyChain
          title="Escape: why was it not detected?"
          chain={d4.escape}
          onChange={(escape) => onChange({ ...d4, escape })}
          disabled={disabled}
        />
      </div>

      <div>
        <h4 className="mb-2 text-sm font-semibold">Ishikawa diagram</h4>
        <div className="bg-surface overflow-x-auto rounded-md border p-3">
          <IshikawaDiagram data={d4.ishikawa} />
        </div>
        <p className="text-muted-foreground mt-2 text-xs">
          A cause marked &ldquo;(root cause)&rdquo; is set in bold; one marked
          &ldquo;(ruled out: reason)&rdquo; in italics.
        </p>
        <details
          className="group/causes mt-3"
          open={causesOpen}
          onToggle={(e) => setCausesOpen(e.currentTarget.open)}
        >
          <summary className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm font-medium focus-visible:ring-1 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="h-4 w-4 transition-transform group-open/causes:rotate-90"
              aria-hidden
            />
            Edit the effect and causes ({causeCount}{' '}
            {causeCount === 1 ? 'cause' : 'causes'})
          </summary>
          <TextField
            label="Effect"
            className="mt-3 max-w-xl"
            value={d4.ishikawa.effect}
            onChange={(effect) => setIshikawa({ ...d4.ishikawa, effect })}
            disabled={disabled}
          />
          <div className="mt-4 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
            {ISHIKAWA_CATEGORIES.map((category) => (
              <fieldset key={category} className="min-w-0">
                <legend className="mb-1.5 text-xs font-semibold">
                  {ISHIKAWA_LABELS[category]}
                </legend>
                <RowList
                  items={d4.ishikawa.causes[category]}
                  onChange={(causes) =>
                    setIshikawa({
                      ...d4.ishikawa,
                      causes: { ...d4.ishikawa.causes, [category]: causes },
                    })
                  }
                  makeItem={() => ''}
                  max={6}
                  disabled={disabled}
                  addLabel="Add cause"
                  emptyLabel="No cause listed."
                  layout="plain"
                  renderItem={(cause, update, i) => (
                    <TextField
                      label={`${ISHIKAWA_LABELS[category]} cause ${i + 1}`}
                      hideLabel
                      value={cause}
                      onChange={update}
                      disabled={disabled}
                    />
                  )}
                />
              </fieldset>
            ))}
          </div>
        </details>
      </div>

      <section className="grid gap-2 border-t pt-4">
        <h4 className="text-sm font-semibold">Verification</h4>
        <p className="text-muted-foreground text-xs">
          The evidence a customer asks for: the test, trial or data that turned
          each root cause on and off.
        </p>
        <TextAreaField
          label="How the root causes were verified"
          placeholder="For example: reproduced the defect with a worn tool on 20 parts"
          value={d4.verifiedBy}
          onChange={(verifiedBy) => onChange({ ...d4, verifiedBy })}
          disabled={disabled}
        />
      </section>
    </div>
  );
}
