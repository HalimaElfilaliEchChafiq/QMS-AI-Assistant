'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { Check, CheckCircle2, Circle } from 'lucide-react';

import {
  DISCIPLINES,
  type Discipline,
  type EightDReport,
  checkEightD,
} from '@kit/quality/eight-d';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/utils';

import { formatDate } from '~/components/quality/format';
import { StatusPill } from '~/components/quality/pills';
import {
  issueLabel,
  orphanImplementations,
  pruneBlankRows,
  removeD5Action,
} from '~/lib/eight-d-forms';
import { useUnsavedChangesGuard } from '~/lib/unsaved-changes';

import {
  CheckField,
  RowList,
  SelectField,
  TextAreaField,
  TextField,
} from './form-bits';
import { DISCIPLINE_ACTIONS_ID, RootCauseEditor } from './root-cause-editor';

const NAMES: Record<Discipline, string> = {
  D1: 'Team',
  D2: 'Problem description',
  D3: 'Containment',
  D4: 'Root cause',
  D5: 'Corrective actions',
  D6: 'Implementation',
  D7: 'Prevent recurrence',
  D8: 'Closure',
};

const PURPOSE: Record<Discipline, string> = {
  D1: 'A cross-functional team with a leader who owns the report.',
  D2: 'The defect stated as facts: what, where, when, how many, how it was found.',
  D3: 'Protect the customer now: sort, re-test or replace suspect parts, and verify it worked.',
  D4: 'Why it occurred and why it escaped detection, verified on real parts.',
  D5: 'Permanent actions, at least one for the occurrence cause and one for the escape cause.',
  D6: 'When each action was implemented and the evidence that it works.',
  D7: 'Update the PFMEA and control plan, record the lessons learned, check similar products.',
  D8: 'Close the report once every discipline is complete.',
};

interface Issue {
  path: string;
  message: string;
}

export function EightDEditor({
  id,
  initialTitle,
  initialReport,
  initialUpdatedAt,
  canEdit,
}: {
  id: string;
  initialTitle: string;
  initialReport: EightDReport;
  /** updated_at of the loaded version; the save is refused if someone saved after it. */
  initialUpdatedAt: string;
  canEdit: boolean;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [report, setReport] = useState(initialReport);
  const [saved, setSaved] = useState({
    title: initialTitle,
    report: initialReport,
  });
  const [selected, setSelected] = useState<Discipline>(
    () =>
      checkEightD(initialReport).find((c) => !c.complete)?.discipline ?? 'D8',
  );
  const [updatedAt, setUpdatedAt] = useState(initialUpdatedAt);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{
    message: string;
    issues: Issue[];
  } | null>(null);

  const checks = useMemo(() => checkEightD(report), [report]);
  // Blank rows the user added but never filled are not unsaved work: the save drops them.
  const dirty =
    title !== saved.title ||
    JSON.stringify(pruneBlankRows(report)) !== JSON.stringify(saved.report);
  const check = checks.find((c) => c.discipline === selected)!;
  const disabled = !canEdit;

  const save = useCallback(async () => {
    if (!canEdit || saving || !dirty) return;
    setSaving(true);
    setSaveError(null);
    const toSave = pruneBlankRows(report);
    try {
      const response = await fetch(`/api/qms/8d/reports/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, report: toSave, updatedAt }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        issues?: Issue[];
        updatedAt?: string;
      };
      if (!response.ok) {
        setSaveError({
          message: body.error ?? 'The report could not be saved.',
          issues: body.issues ?? [],
        });
        return;
      }
      // Only the baseline moves: edits typed while the request was in flight stay in the form.
      setSaved({ title, report: toSave });
      if (body.updatedAt) setUpdatedAt(body.updatedAt);
    } catch {
      setSaveError({
        message:
          'The server could not be reached. Your changes are still here; try again.',
        issues: [],
      });
    } finally {
      setSaving(false);
    }
  }, [canEdit, dirty, id, report, saving, title, updatedAt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  useUnsavedChangesGuard(dirty);

  const set = <K extends keyof EightDReport>(key: K, value: EightDReport[K]) =>
    setReport((r) => ({ ...r, [key]: value }));
  const done = checks.filter((c) => c.complete).length;

  return (
    <div className="flex flex-col gap-4 pb-8">
      <div className="bg-surface flex flex-wrap items-center justify-between gap-4 rounded-md border px-4 py-3">
        <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs">
              Customer complaint
            </dt>
            <dd>{report.complaint.reference}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Customer</dt>
            <dd>{report.complaint.customer}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Part</dt>
            <dd>{report.complaint.part}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Received</dt>
            <dd className="tabular-nums">
              {formatDate(report.complaint.receivedOn)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Progress</dt>
            <dd className="tabular-nums">{done} of 8 disciplines complete</dd>
          </div>
        </dl>
        <div className="flex h-8 items-center gap-3">
          <span
            className="text-muted-foreground flex items-center gap-1.5 text-xs"
            aria-live="polite"
          >
            {canEdit && !dirty && !saving ? (
              <Check className="text-success h-3.5 w-3.5" aria-hidden />
            ) : null}
            {!canEdit
              ? 'Read only: only the author or an admin can edit'
              : saving
                ? 'Saving...'
                : dirty
                  ? 'Unsaved changes'
                  : 'All changes saved'}
          </span>
          {canEdit && (dirty || saving) ? (
            <Button
              size="sm"
              onClick={() => void save()}
              disabled={saving}
              title="Save (Ctrl+S)"
            >
              Save
            </Button>
          ) : null}
        </div>
      </div>

      {saveError ? (
        <div
          role="alert"
          className="border-danger/40 bg-danger-subtle text-danger rounded-md border px-4 py-3 text-sm"
        >
          <p className="font-medium">{saveError.message}</p>
          {saveError.issues.length ? (
            <ul className="mt-1 list-disc pl-5">
              {saveError.issues.slice(0, 6).map((i) => (
                <li key={`${i.path}-${i.message}`}>
                  <span className="font-medium">{issueLabel(i.path)}</span>:{' '}
                  {i.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[18rem_1fr]">
        <nav
          aria-label="Disciplines"
          className="bg-surface self-start rounded-md border p-2 lg:sticky lg:top-4"
        >
          <ol className="grid grid-cols-1 gap-0.5">
            {DISCIPLINES.map((d) => {
              const c = checks.find((x) => x.discipline === d)!;
              return (
                <li key={d}>
                  <button
                    type="button"
                    onClick={() => setSelected(d)}
                    aria-current={selected === d ? 'step' : undefined}
                    className={cn(
                      'hover:bg-surface-sunken focus-visible:ring-ring flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-none',
                      selected === d && 'bg-surface-sunken font-medium',
                    )}
                  >
                    {c.complete ? (
                      <CheckCircle2
                        className="text-success h-4 w-4 shrink-0"
                        aria-label="complete"
                      />
                    ) : (
                      <Circle
                        className="text-muted-foreground h-4 w-4 shrink-0"
                        aria-label="incomplete"
                      />
                    )}
                    <span className="text-muted-foreground w-6 text-xs font-medium tabular-nums">
                      {d}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{NAMES[d]}</span>
                    {!c.complete ? (
                      <span
                        className="text-muted-foreground text-xs tabular-nums"
                        title={c.gaps.join('; ')}
                      >
                        {c.gaps.length} to fill
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <section
          aria-labelledby="discipline-title"
          className="bg-surface min-w-0 rounded-md border"
        >
          <header className="flex items-start justify-between gap-4 border-b px-4 py-3">
            <div>
              <h2
                id="discipline-title"
                className="flex items-center gap-2 text-sm font-semibold"
              >
                {selected} {NAMES[selected]}
                {selected === 'D4' ? (
                  report.d4RootCause?.verifiedBy.trim() ? (
                    <StatusPill tone="success">Verified</StatusPill>
                  ) : (
                    <StatusPill tone="warning">Not verified</StatusPill>
                  )
                ) : null}
              </h2>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {PURPOSE[selected]}
              </p>
            </div>
            {/* A discipline editor may render its main action here (D4: redraft). */}
            <div id={DISCIPLINE_ACTIONS_ID} className="shrink-0" />
          </header>
          {!check.complete ? (
            <div className="bg-warning-subtle border-b px-4 py-2.5 text-sm">
              <p className="text-warning text-xs font-semibold">
                Missing for this discipline
              </p>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {check.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="grid gap-4 p-4">
            {selected === 'D1' ? (
              <>
                <TextField
                  label="Report title"
                  value={title}
                  onChange={setTitle}
                  disabled={disabled}
                  className="max-w-xl"
                />
                <TextField
                  label="Team leader"
                  value={report.d1Team.leader}
                  onChange={(leader) =>
                    set('d1Team', { ...report.d1Team, leader })
                  }
                  disabled={disabled}
                  className="max-w-sm"
                />
                <RowList
                  items={report.d1Team.members}
                  onChange={(members) =>
                    set('d1Team', { ...report.d1Team, members })
                  }
                  makeItem={() => ({ name: '', role: '' })}
                  disabled={disabled}
                  addLabel="Add member"
                  emptyLabel="No team member yet."
                  renderItem={(m, update) => (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <TextField
                        label="Name"
                        value={m.name}
                        onChange={(name) => update({ ...m, name })}
                        disabled={disabled}
                      />
                      <TextField
                        label="Role"
                        value={m.role}
                        onChange={(role) => update({ ...m, role })}
                        disabled={disabled}
                      />
                    </div>
                  )}
                />
              </>
            ) : null}

            {selected === 'D2' ? (
              <div className="grid gap-3 md:grid-cols-2">
                {(
                  [
                    ['what', 'What is the defect?'],
                    ['where', 'Where was it found?'],
                    ['when', 'When did it occur?'],
                    ['howMany', 'How many parts are affected?'],
                    ['howDetected', 'How was it detected?'],
                  ] as const
                ).map(([key, label]) => (
                  <TextAreaField
                    key={key}
                    label={label}
                    value={report.d2Problem[key]}
                    onChange={(v) =>
                      set('d2Problem', { ...report.d2Problem, [key]: v })
                    }
                    disabled={disabled}
                  />
                ))}
              </div>
            ) : null}

            {selected === 'D3' ? (
              <RowList
                items={report.d3Containment}
                onChange={(v) => set('d3Containment', v)}
                makeItem={() => ({
                  action: '',
                  owner: '',
                  due: report.complaint.receivedOn,
                  verified: false,
                })}
                disabled={disabled}
                addLabel="Add containment action"
                emptyLabel="No containment action yet."
                renderItem={(a, update) => (
                  <div className="grid gap-2 md:grid-cols-[1fr_12rem_10rem]">
                    <TextField
                      label="Action"
                      value={a.action}
                      onChange={(action) => update({ ...a, action })}
                      disabled={disabled}
                    />
                    <TextField
                      label="Owner"
                      value={a.owner}
                      onChange={(owner) => update({ ...a, owner })}
                      disabled={disabled}
                    />
                    <TextField
                      label="Due"
                      type="date"
                      value={a.due}
                      onChange={(due) => update({ ...a, due })}
                      disabled={disabled}
                    />
                    <CheckField
                      label="Effectiveness verified"
                      checked={a.verified}
                      onChange={(verified) => update({ ...a, verified })}
                      disabled={disabled}
                    />
                  </div>
                )}
              />
            ) : null}

            {selected === 'D4' ? (
              <RootCauseEditor
                reportId={id}
                updatedAt={updatedAt}
                report={report}
                onChange={(d4) => set('d4RootCause', d4)}
                onUpdatedAt={setUpdatedAt}
                disabled={disabled}
              />
            ) : null}

            {selected === 'D5' ? (
              <RowList
                items={report.d5Actions}
                onChange={(v) => set('d5Actions', v)}
                onRemove={(index) => setReport((r) => removeD5Action(r, index))}
                makeItem={() => ({
                  action: '',
                  owner: '',
                  due: report.complaint.receivedOn,
                  addresses: 'occurrence' as const,
                })}
                disabled={disabled}
                addLabel="Add corrective action"
                emptyLabel="No corrective action yet."
                renderItem={(a, update) => (
                  <div className="grid gap-2 md:grid-cols-[1fr_12rem_10rem_10rem]">
                    <TextField
                      label="Action"
                      value={a.action}
                      onChange={(action) => update({ ...a, action })}
                      disabled={disabled}
                    />
                    <TextField
                      label="Owner"
                      value={a.owner}
                      onChange={(owner) => update({ ...a, owner })}
                      disabled={disabled}
                    />
                    <TextField
                      label="Due"
                      type="date"
                      value={a.due}
                      onChange={(due) => update({ ...a, due })}
                      disabled={disabled}
                    />
                    <SelectField
                      label="Addresses"
                      value={a.addresses}
                      options={[
                        { value: 'occurrence', label: 'Occurrence' },
                        { value: 'escape', label: 'Escape' },
                      ]}
                      onChange={(addresses) => update({ ...a, addresses })}
                      disabled={disabled}
                    />
                  </div>
                )}
              />
            ) : null}

            {selected === 'D6' && orphanImplementations(report).length > 0 ? (
              <div
                role="alert"
                className="border-warning/40 bg-warning-subtle flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
              >
                <span>
                  {orphanImplementations(report).length} implementation record
                  {orphanImplementations(report).length === 1
                    ? ' refers'
                    : 's refer'}{' '}
                  to a corrective action that no longer exists.
                </span>
                {!disabled ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      set(
                        'd6Implementation',
                        report.d6Implementation.filter(
                          (r) => r.actionIndex < report.d5Actions.length,
                        ),
                      )
                    }
                  >
                    Remove{' '}
                    {orphanImplementations(report).length === 1 ? 'it' : 'them'}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {selected === 'D6' ? (
              report.d5Actions.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Add corrective actions in D5 first.
                </p>
              ) : (
                <ul className="grid gap-2">
                  {report.d5Actions.map((a, index) => {
                    const record = report.d6Implementation.find(
                      (r) => r.actionIndex === index,
                    );
                    const update = (next: typeof record | null) =>
                      set(
                        'd6Implementation',
                        [
                          ...report.d6Implementation.filter(
                            (r) => r.actionIndex !== index,
                          ),
                          ...(next ? [next] : []),
                        ].sort((x, y) => x.actionIndex - y.actionIndex),
                      );
                    return (
                      <li
                        key={index}
                        className="bg-surface-sunken/60 grid gap-2 rounded-md border p-3"
                      >
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="font-medium">
                            {a.action || `Action ${index + 1}`}
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {a.addresses === 'occurrence'
                              ? 'Occurrence'
                              : 'Escape'}
                          </span>
                        </div>
                        <CheckField
                          label="Implemented"
                          checked={!!record}
                          onChange={(on) =>
                            update(
                              on
                                ? {
                                    actionIndex: index,
                                    implementedOn: a.due,
                                    effectiveness: '',
                                  }
                                : null,
                            )
                          }
                          disabled={disabled}
                        />
                        {record ? (
                          <div className="grid gap-2 md:grid-cols-[10rem_1fr]">
                            <TextField
                              label="Implemented on"
                              type="date"
                              value={record.implementedOn}
                              onChange={(implementedOn) =>
                                update({ ...record, implementedOn })
                              }
                              disabled={disabled}
                            />
                            <TextField
                              label="Evidence of effectiveness"
                              value={record.effectiveness}
                              onChange={(effectiveness) =>
                                update({ ...record, effectiveness })
                              }
                              disabled={disabled}
                            />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )
            ) : null}

            {selected === 'D7' ? (
              <div className="grid gap-3">
                <CheckField
                  label="PFMEA reviewed for this failure mode and its causes"
                  checked={report.d7Prevention.pfmeaReviewed}
                  onChange={(v) =>
                    set('d7Prevention', {
                      ...report.d7Prevention,
                      pfmeaReviewed: v,
                    })
                  }
                  disabled={disabled}
                />
                <CheckField
                  label="Control plan reviewed for new or changed controls"
                  checked={report.d7Prevention.controlPlanReviewed}
                  onChange={(v) =>
                    set('d7Prevention', {
                      ...report.d7Prevention,
                      controlPlanReviewed: v,
                    })
                  }
                  disabled={disabled}
                />
                <TextAreaField
                  label="Lessons learned"
                  value={report.d7Prevention.lessonsLearned}
                  onChange={(v) =>
                    set('d7Prevention', {
                      ...report.d7Prevention,
                      lessonsLearned: v,
                    })
                  }
                  disabled={disabled}
                />
                <TextAreaField
                  label="Similar products and processes checked"
                  value={report.d7Prevention.similarProducts}
                  onChange={(v) =>
                    set('d7Prevention', {
                      ...report.d7Prevention,
                      similarProducts: v,
                    })
                  }
                  disabled={disabled}
                />
              </div>
            ) : null}

            {selected === 'D8' ? (
              <div className="grid gap-3">
                <TextField
                  label="Closed on"
                  type="date"
                  className="max-w-xs"
                  value={report.d8Closure.closedOn ?? ''}
                  onChange={(v) =>
                    set('d8Closure', {
                      ...report.d8Closure,
                      closedOn: v || null,
                    })
                  }
                  disabled={disabled}
                />
                <CheckField
                  label="Team recognised"
                  checked={report.d8Closure.teamRecognised}
                  onChange={(v) =>
                    set('d8Closure', { ...report.d8Closure, teamRecognised: v })
                  }
                  disabled={disabled}
                />
                <p className="text-muted-foreground text-xs">
                  The report counts as closed only when D1 to D8 are all
                  complete.
                </p>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
