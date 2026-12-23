'use client';

import { useRef, useState, useTransition } from 'react';

import { useRouter } from 'next/navigation';

import { CalendarPlus, Plus, Trash2 } from 'lucide-react';

import { Button } from '@kit/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';

import pathsConfig from '~/config/paths.config';
import {
  type AuditorRow,
  type ProcessRow,
  type ProgramForm,
  type StandardCode,
  formProblem,
  formToRequest,
} from '~/lib/audit-forms';
import { sendJson } from '~/lib/send-json';

const STANDARDS: Array<{ value: StandardCode; label: string }> = [
  { value: 'ISO9001', label: 'ISO 9001' },
  { value: 'IATF16949', label: 'IATF 16949' },
];
const RISKS = ['high', 'medium', 'low'] as const;
const MAX_MONTHS = 36;

const cellInput =
  'bg-background focus-visible:border-ring h-8 w-full rounded-sm border px-2 text-sm focus-visible:outline-none';

/** Plan a new programme, prefilled from the latest one so a re-plan changes only what moved. */
/** `replan` labels the trigger for a programme that exists: the dialog then starts from its input. */
export function PlanProgramDialog({
  initial,
  replan = false,
}: {
  initial: ProgramForm;
  replan?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ProgramForm>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Stable row keys: removing a middle row must not move focus or DOM state to its neighbour.
  const keyCounter = useRef(0);
  const newKey = () => `row-${keyCounter.current++}`;
  const keysFor = (f: ProgramForm) => ({
    processes: f.processes.map(newKey),
    auditors: f.auditors.map(newKey),
  });
  const [rowKeys, setRowKeys] = useState(() => keysFor(initial));

  const setProcess = (i: number, patch: Partial<ProcessRow>) =>
    setForm((f) => ({
      ...f,
      processes: f.processes.map((p, j) => (j === i ? { ...p, ...patch } : p)),
    }));
  const setAuditor = (i: number, patch: Partial<AuditorRow>) =>
    setForm((f) => ({
      ...f,
      auditors: f.auditors.map((a, j) => (j === i ? { ...a, ...patch } : a)),
    }));

  function submit() {
    const problem = formProblem(form);
    if (problem) return setError(problem);
    setError(null);
    startTransition(async () => {
      const result = await sendJson<{ id?: string }>(
        '/api/qms/audit/programs',
        'POST',
        { title: form.title, request: formToRequest(form) },
        'The programme could not be planned.',
      );
      if (!result.ok || !result.body.id)
        return setError(
          result.ok ? 'The programme could not be planned.' : result.error,
        );
      setOpen(false);
      router.push(`${pathsConfig.app.audit}?id=${result.body.id}`);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (next) {
          setForm(initial);
          setRowKeys(keysFor(initial));
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        {/* Re-planning replaces the plan people work from, so it is never the primary action (DESIGN.md, rounds 6 to 8). */}
        <Button size="sm" variant={replan ? 'outline' : 'default'}>
          <CalendarPlus className="mr-1.5 h-4 w-4" aria-hidden />
          {replan ? 'Re-plan programme' : 'Plan programme'}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Plan an audit programme</DialogTitle>
          <DialogDescription>
            The planner schedules each process by risk, assigns a qualified
            auditor from outside the process owner&apos;s department, respects
            monthly limits and builds a checklist per clause. The same input
            always gives the same programme.
            {replan
              ? ' Saving adds a new version; the current programme stays in the history.'
              : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-[1fr_10rem_10rem_7rem]">
          <div className="grid gap-1.5">
            <Label htmlFor="plan-title">Title</Label>
            <Input
              id="plan-title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="h-8"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="plan-standard">Standard</Label>
            <select
              id="plan-standard"
              value={form.standard}
              onChange={(e) =>
                setForm({ ...form, standard: e.target.value as StandardCode })
              }
              className={cellInput}
            >
              {STANDARDS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="plan-start">First month</Label>
            <Input
              id="plan-start"
              type="month"
              value={form.startMonth}
              onChange={(e) => setForm({ ...form, startMonth: e.target.value })}
              className="h-8"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="plan-months">Months</Label>
            <Input
              id="plan-months"
              type="number"
              min={1}
              max={MAX_MONTHS}
              value={form.months}
              onChange={(e) =>
                setForm({ ...form, months: Number(e.target.value) })
              }
              className="h-8 tabular-nums"
            />
          </div>
        </div>

        <fieldset className="mt-2">
          <legend className="mb-1.5 text-sm font-medium">Processes</legend>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-surface-sunken">
                <tr className="text-muted-foreground text-left text-xs">
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Department
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Owner
                  </th>
                  <th scope="col" className="w-28 px-2 py-1.5 font-medium">
                    Risk
                  </th>
                  <th scope="col" className="w-72 px-2 py-1.5 font-medium">
                    Clauses
                  </th>
                  <th scope="col" className="w-10">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {form.processes.map((p, i) => (
                  <tr key={rowKeys.processes[i] ?? i} className="border-t">
                    <td className="p-1">
                      <input
                        aria-label={`Process ${i + 1} name`}
                        value={p.name}
                        onChange={(e) =>
                          setProcess(i, { name: e.target.value })
                        }
                        className={cellInput}
                      />
                    </td>
                    <td className="p-1">
                      <input
                        aria-label={`Process ${i + 1} department`}
                        value={p.department}
                        onChange={(e) =>
                          setProcess(i, { department: e.target.value })
                        }
                        className={cellInput}
                      />
                    </td>
                    <td className="p-1">
                      <input
                        aria-label={`Process ${i + 1} owner`}
                        value={p.owner}
                        onChange={(e) =>
                          setProcess(i, { owner: e.target.value })
                        }
                        className={cellInput}
                      />
                    </td>
                    <td className="p-1">
                      <select
                        aria-label={`Process ${i + 1} risk`}
                        value={p.risk}
                        onChange={(e) =>
                          setProcess(i, {
                            risk: e.target.value as ProcessRow['risk'],
                          })
                        }
                        className={cellInput}
                      >
                        {RISKS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1">
                      <input
                        aria-label={`Process ${i + 1} clauses`}
                        value={p.clauses}
                        onChange={(e) =>
                          setProcess(i, { clauses: e.target.value })
                        }
                        placeholder="8.5.1, 7.1.5"
                        className={`${cellInput} tabular-nums`}
                      />
                    </td>
                    <td className="p-1">
                      <button
                        type="button"
                        onClick={() => {
                          setForm((f) => ({
                            ...f,
                            processes: f.processes.filter((_, j) => j !== i),
                          }));
                          setRowKeys((k) => ({
                            ...k,
                            processes: k.processes.filter((_, j) => j !== i),
                          }));
                        }}
                        aria-label={`Remove process ${i + 1}`}
                        className="text-muted-foreground hover:text-danger focus-visible:text-danger flex h-8 w-8 items-center justify-center rounded-sm focus-visible:outline-none"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-1"
            onClick={() => {
              setRowKeys((k) => ({
                ...k,
                processes: [...k.processes, newKey()],
              }));
              setForm((f) => ({
                ...f,
                processes: [
                  ...f.processes,
                  {
                    name: '',
                    department: '',
                    owner: '',
                    risk: 'medium',
                    clauses: '',
                  },
                ],
              }));
            }}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden />
            Add process
          </Button>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Auditors</legend>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-sunken">
                <tr className="text-muted-foreground text-left text-xs">
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Department
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Qualified for
                  </th>
                  <th scope="col" className="w-28 px-2 py-1.5 font-medium">
                    Max per month
                  </th>
                  <th scope="col" className="w-10">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {form.auditors.map((a, i) => (
                  <tr key={rowKeys.auditors[i] ?? i} className="border-t">
                    <td className="p-1">
                      <input
                        aria-label={`Auditor ${i + 1} name`}
                        value={a.name}
                        onChange={(e) =>
                          setAuditor(i, { name: e.target.value })
                        }
                        className={cellInput}
                      />
                    </td>
                    <td className="p-1">
                      <input
                        aria-label={`Auditor ${i + 1} department`}
                        value={a.department}
                        onChange={(e) =>
                          setAuditor(i, { department: e.target.value })
                        }
                        className={cellInput}
                      />
                    </td>
                    <td className="p-1">
                      <div className="flex gap-3 px-1">
                        {STANDARDS.map((s) => (
                          <label
                            key={s.value}
                            className="flex items-center gap-1.5 text-sm whitespace-nowrap"
                          >
                            <input
                              type="checkbox"
                              className="accent-primary h-4 w-4"
                              checked={a.standards.includes(s.value)}
                              onChange={(e) =>
                                setAuditor(i, {
                                  standards: e.target.checked
                                    ? [...a.standards, s.value]
                                    : a.standards.filter((x) => x !== s.value),
                                })
                              }
                            />
                            {s.label}
                          </label>
                        ))}
                      </div>
                    </td>
                    <td className="p-1">
                      <input
                        aria-label={`Auditor ${i + 1} maximum audits per month`}
                        type="number"
                        min={1}
                        max={20}
                        value={a.maxAuditsPerMonth}
                        onChange={(e) =>
                          setAuditor(i, {
                            maxAuditsPerMonth: Number(e.target.value),
                          })
                        }
                        className={`${cellInput} tabular-nums`}
                      />
                    </td>
                    <td className="p-1">
                      <button
                        type="button"
                        onClick={() => {
                          setForm((f) => ({
                            ...f,
                            auditors: f.auditors.filter((_, j) => j !== i),
                          }));
                          setRowKeys((k) => ({
                            ...k,
                            auditors: k.auditors.filter((_, j) => j !== i),
                          }));
                        }}
                        aria-label={`Remove auditor ${i + 1}`}
                        className="text-muted-foreground hover:text-danger focus-visible:text-danger flex h-8 w-8 items-center justify-center rounded-sm focus-visible:outline-none"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-1"
            onClick={() => {
              setRowKeys((k) => ({
                ...k,
                auditors: [...k.auditors, newKey()],
              }));
              setForm((f) => ({
                ...f,
                auditors: [
                  ...f.auditors,
                  {
                    name: '',
                    department: '',
                    standards: [f.standard],
                    maxAuditsPerMonth: 2,
                  },
                ],
              }));
            }}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden />
            Add auditor
          </Button>
        </fieldset>

        {error ? (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={pending}>
            {pending ? 'Planning...' : 'Plan and save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
