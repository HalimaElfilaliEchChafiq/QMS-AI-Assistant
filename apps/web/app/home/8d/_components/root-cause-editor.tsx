'use client';

import { useState } from 'react';

import { ArrowDown, Sparkles } from 'lucide-react';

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

import { IshikawaDiagram } from './ishikawa-diagram';
import { RowList, TextField } from './form-bits';

type D4 = NonNullable<EightDReport['d4RootCause']>;

function emptyChain(problem: string): FiveWhy {
  return { problem, steps: Array.from({ length: MIN_WHYS }, () => ({ why: '', because: '' })) };
}

function emptyAnalysis(report: EightDReport): D4 {
  const problem = report.d2Problem.what || report.complaint.part;
  return {
    occurrence: emptyChain(problem),
    escape: emptyChain(`Why was "${problem}" not detected?`),
    ishikawa: { effect: problem, causes: Object.fromEntries(ISHIKAWA_CATEGORIES.map((c) => [c, []])) as unknown as Ishikawa['causes'] },
    verifiedBy: '',
  };
}

function WhyChain({ title, chain, onChange, disabled }: { title: string; chain: FiveWhy; onChange: (c: FiveWhy) => void; disabled: boolean }) {
  const last = chain.steps.length - 1;
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-sm font-semibold">{title}</h4>
      <TextField label="Starting point" value={chain.problem} onChange={(problem) => onChange({ ...chain, problem })} disabled={disabled} />
      <ol className="mt-2 grid gap-1">
        {chain.steps.map((step, i) => (
          <li key={i}>
            <ArrowDown className="text-muted-foreground mx-auto my-1 h-4 w-4" aria-hidden />
            <div className={i === last ? 'border-primary bg-primary/5 rounded-md border-2 p-2.5' : 'rounded-md border p-2.5'}>
              <div className="mb-1.5 flex items-baseline justify-between text-xs">
                <span className="text-muted-foreground font-medium">Why {i + 1}</span>
                {i === last ? <span className="text-primary font-semibold">Root cause</span> : null}
              </div>
              <div className="grid gap-2">
                <TextField
                  label="Question"
                  value={step.why}
                  onChange={(why) => onChange({ ...chain, steps: chain.steps.map((s, k) => (k === i ? { ...s, why } : s)) })}
                  disabled={disabled}
                />
                <TextField
                  label="Because"
                  value={step.because}
                  onChange={(because) => onChange({ ...chain, steps: chain.steps.map((s, k) => (k === i ? { ...s, because } : s)) })}
                  disabled={disabled}
                />
              </div>
            </div>
          </li>
        ))}
      </ol>
      {!disabled ? (
        <div className="mt-2 flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={chain.steps.length >= MAX_WHYS} onClick={() => onChange({ ...chain, steps: [...chain.steps, { why: '', because: '' }] })}>
            Add a why
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={chain.steps.length <= MIN_WHYS} onClick={() => onChange({ ...chain, steps: chain.steps.slice(0, -1) })}>
            Remove the last why
          </Button>
        </div>
      ) : null}
    </div>
  );
}

interface DraftResponse {
  analysis?: RootCauseAnalysis;
  references?: Array<{ title: string }>;
  error?: string;
}

export function RootCauseEditor({ report, onChange, disabled }: { report: EightDReport; onChange: (d4: D4 | null) => void; disabled: boolean }) {
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [references, setReferences] = useState<string[]>([]);
  const d4 = report.d4RootCause;

  async function draft() {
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
        }),
      });
      const body = (await response.json().catch(() => ({}))) as DraftResponse;
      if (!response.ok || !body.analysis) {
        setDraftError(body.error ?? 'The draft failed. Try again.');
        return;
      }
      onChange({ ...body.analysis, verifiedBy: d4?.verifiedBy ?? '' });
      setReferences((body.references ?? []).map((r) => r.title));
    } catch {
      setDraftError('The server could not be reached. Check your connection and try again.');
    } finally {
      setDrafting(false);
    }
  }

  const draftButton = !disabled ? (
    <Button type="button" variant={d4 ? 'outline' : 'default'} size="sm" onClick={draft} disabled={drafting}>
      <Sparkles className="mr-1.5 h-4 w-4" aria-hidden />
      {drafting ? 'Drafting from your documents...' : d4 ? 'Redraft with the model' : 'Draft with the model'}
    </Button>
  ) : null;

  if (!d4) {
    return (
      <div className="grid justify-items-start gap-3">
        <p className="text-muted-foreground max-w-prose text-sm">
          Analyse why the defect occurred and why it escaped detection, with a 5-Why chain for each and an Ishikawa diagram of candidate causes. The model can draft a
          first version from your procedures; you review and edit every line.
        </p>
        <div className="flex gap-2">
          {draftButton}
          {!disabled ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onChange(emptyAnalysis(report))}>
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

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        {draftButton}
        {references.length ? <p className="text-muted-foreground text-xs">Draft based on: {references.join('; ')}. Review every line before saving.</p> : null}
        {draftError ? (
          <p role="alert" className="text-danger text-sm">
            {draftError}
          </p>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <WhyChain title="Occurrence: why did it happen?" chain={d4.occurrence} onChange={(occurrence) => onChange({ ...d4, occurrence })} disabled={disabled} />
        <WhyChain title="Escape: why was it not detected?" chain={d4.escape} onChange={(escape) => onChange({ ...d4, escape })} disabled={disabled} />
      </div>

      <div>
        <h4 className="mb-2 text-sm font-semibold">Ishikawa diagram</h4>
        <div className="bg-surface rounded-md border p-3">
          <IshikawaDiagram data={d4.ishikawa} />
        </div>
        <TextField label="Effect" className="mt-3 max-w-xl" value={d4.ishikawa.effect} onChange={(effect) => setIshikawa({ ...d4.ishikawa, effect })} disabled={disabled} />
        <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {ISHIKAWA_CATEGORIES.map((category) => (
            <fieldset key={category} className="min-w-0">
              <legend className="mb-1.5 text-xs font-semibold">{ISHIKAWA_LABELS[category]}</legend>
              <RowList
                items={d4.ishikawa.causes[category]}
                onChange={(causes) => setIshikawa({ ...d4.ishikawa, causes: { ...d4.ishikawa.causes, [category]: causes } })}
                makeItem={() => ''}
                max={6}
                disabled={disabled}
                addLabel="Add cause"
                emptyLabel="No cause listed."
                renderItem={(cause, update, i) => <TextField label={`Cause ${i + 1}`} value={cause} onChange={update} disabled={disabled} />}
              />
            </fieldset>
          ))}
        </div>
      </div>

      <TextField
        label="How the root causes were verified"
        placeholder="For example: reproduced the defect with a worn tool on 20 parts"
        value={d4.verifiedBy}
        onChange={(verifiedBy) => onChange({ ...d4, verifiedBy })}
        disabled={disabled}
      />
    </div>
  );
}
