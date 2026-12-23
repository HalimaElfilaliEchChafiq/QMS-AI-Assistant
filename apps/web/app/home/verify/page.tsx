'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { FileText, Upload, X } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { Input } from '@kit/ui/input';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';
import { cn } from '@kit/ui/utils';

import { StatusPill, type StatusTone } from '~/components/quality/pills';
import { DataTable, HeadRow, Td, Th, Tr } from '~/components/quality/table';
import { referral } from '~/lib/hand-over';

interface CatalogueEntry {
  standard: 'ISO9001' | 'IATF16949';
  clause: string;
  title: string;
  summary: string;
}

type Standard = CatalogueEntry['standard'];
type FindingStatus = 'met' | 'partial' | 'missing' | 'needs-review';

interface Finding {
  clause: string;
  title: string;
  requirement: string;
  status: FindingStatus;
  passageId: string | null;
  heading: string | null;
  quote: string | null;
  explanation: string;
}

interface VerifyResult {
  fileName: string;
  standard: string;
  model: string;
  passages: number;
  findings: Finding[];
  summary: Record<FindingStatus, number>;
}

/** Worst first, in the summary and in the table. */
/** Cells in a finding row start at the top, so clause, status, quote and assessment line up. */
const TOP = 'py-2.5 align-top';

/** A referred finding hands its point to another company document (see referral()). */
type ShownStatus = FindingStatus | 'referred';

const STATUS: Record<ShownStatus, { label: string; tone: StatusTone }> = {
  missing: { label: 'Missing', tone: 'danger' },
  partial: { label: 'Partial', tone: 'warning' },
  referred: { label: 'Referred', tone: 'neutral' },
  'needs-review': { label: 'Needs review', tone: 'info' },
  met: { label: 'Met', tone: 'success' },
};
const STATUS_ORDER = Object.keys(STATUS) as ShownStatus[];

interface ShownFinding extends Finding {
  shown: ShownStatus;
  referredTo: string[];
}

function shownFindings(result: VerifyResult): ShownFinding[] {
  return result.findings
    .map((f): ShownFinding => {
      const r = referral(f, result.fileName);
      return r
        ? {
            ...f,
            shown: 'referred',
            referredTo: r.targets,
            explanation: r.explanation,
          }
        : { ...f, shown: f.status, referredTo: [] };
    })
    .sort(
      (a, b) => STATUS_ORDER.indexOf(a.shown) - STATUS_ORDER.indexOf(b.shown),
    );
}
/** Assessments longer than this are clamped to two lines (about two lines at the column width). */

const STANDARDS: { value: Standard; label: string; hint: string }[] = [
  { value: 'IATF16949', label: 'IATF 16949', hint: 'Includes ISO 9001' },
  { value: 'ISO9001', label: 'ISO 9001', hint: 'Base requirements only' },
];

/** Top-level clause headings shared by ISO 9001 and IATF 16949. */
const CHAPTERS: Record<string, string> = {
  '4': 'Context of the organization',
  '5': 'Leadership',
  '6': 'Planning',
  '7': 'Support',
  '8': 'Operation',
  '9': 'Performance evaluation',
  '10': 'Improvement',
};

const ACCEPTED = ['.pdf', '.docx', '.txt', '.md'];

function chapterOf(clause: string) {
  return clause.split('.')[0] ?? clause;
}

function useElapsedSeconds(running: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    setSeconds(0);
    const started = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [running]);
  return seconds;
}

function Dropzone({
  file,
  onFile,
}: {
  file: File | null;
  onFile: (file: File | null, error?: string) => void;
}) {
  const [dragging, setDragging] = useState(false);

  function accept(candidate: File | undefined) {
    if (!candidate) return;
    const ok = ACCEPTED.some((ext) =>
      candidate.name.toLowerCase().endsWith(ext),
    );
    onFile(
      ok ? candidate : null,
      ok ? undefined : `${candidate.name} is not a PDF, DOCX, TXT or MD file.`,
    );
  }

  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        accept(e.dataTransfer.files[0]);
      }}
      className={cn(
        'focus-within:ring-ring bg-surface flex cursor-pointer items-center gap-3 rounded-md border-2 border-dashed px-4 py-4 transition-colors focus-within:ring-2',
        dragging
          ? 'border-primary bg-muted/60'
          : file
            ? 'border-border border-solid'
            : 'border-border hover:border-muted-foreground/60',
      )}
    >
      <span
        className="bg-muted flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
        aria-hidden
      >
        {file ? (
          <FileText className="h-4 w-4" />
        ) : (
          <Upload className="text-muted-foreground h-4 w-4" />
        )}
      </span>
      <span className="grid min-w-0 gap-0.5 text-sm">
        <span className="truncate font-medium">
          {file ? file.name : 'Drop a procedure here, or browse'}
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {file
            ? `${(file.size / 1024).toFixed(1)} KB. Select to replace.`
            : 'PDF, DOCX, TXT or MD. Read in memory, not stored.'}
        </span>
      </span>
      <input
        type="file"
        accept={ACCEPTED.join(',')}
        className="sr-only"
        onChange={(e) => accept(e.target.files?.[0])}
      />
    </label>
  );
}

function ResultsSkeleton({ count }: { count: number }) {
  return (
    <div className="bg-surface grid gap-3 rounded-md border p-4" aria-hidden>
      <Skeleton className="h-5 w-72" />
      {Array.from({ length: Math.min(count, 4) }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

/** "P4" (the fourth passage of the uploaded procedure) as "Passage 4". */
function passageLabel(id: string): string {
  const match = /^P(\d+)$/.exec(id);
  return match ? `Passage ${match[1]}` : id;
}

function Results({ result }: { result: VerifyResult }) {
  const findings = shownFindings(result);
  const count = (s: ShownStatus) =>
    findings.filter((f) => f.shown === s).length;
  return (
    <section
      aria-labelledby="results-title"
      className="bg-surface rounded-md border"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 id="results-title" className="truncate text-sm font-semibold">
            {result.fileName}
          </h2>
          <p className="text-muted-foreground text-xs">
            {result.findings.length} requirements against {result.passages}{' '}
            passages, checked by the{' '}
            <span
              className="underline decoration-dotted underline-offset-2"
              title={result.model}
            >
              local model
            </span>
          </p>
        </div>
        <ul
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
          aria-label="Summary"
        >
          {STATUS_ORDER.map((s) => (
            <li key={s}>
              {count(s) > 0 ? (
                <StatusPill tone={STATUS[s].tone}>
                  <span className="tabular-nums">{count(s)}</span>
                  &nbsp;{STATUS[s].label.toLowerCase()}
                </StatusPill>
              ) : (
                // A zero count is plain text, so the counts that need work stand out.
                <span className="text-muted-foreground px-1.5 text-xs">
                  <span className="tabular-nums">0</span>&nbsp;
                  {STATUS[s].label.toLowerCase()}
                </span>
              )}
            </li>
          ))}
        </ul>
      </header>
      <DataTable>
        <HeadRow>
          <Th className="w-72">Requirement</Th>
          <Th className="w-32">Status</Th>
          <Th className="w-[34%]">Evidence in the procedure</Th>
          <Th>Assessment</Th>
        </HeadRow>
        <tbody>
          {findings.map((f) => (
            <Tr key={f.clause}>
              <Td className={TOP}>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {f.clause}
                </span>
                <span className="block font-medium">{f.title}</span>
                {/* The requirement checked, so the status can be judged without opening the standard. */}
                <RequirementText text={f.requirement} />
              </Td>
              <Td className={TOP}>
                {/* Nudged to the first text line of the neighbouring cells. */}
                <StatusPill className="mt-0.5" tone={STATUS[f.shown].tone}>
                  {STATUS[f.shown].label}
                </StatusPill>
                {f.referredTo.length > 0 ? (
                  <span className="text-muted-foreground mt-1 block text-xs whitespace-nowrap">
                    to {f.referredTo.join(', ')}
                  </span>
                ) : null}
              </Td>
              <Td className={TOP}>
                {f.quote ? (
                  <blockquote className="border-l-2 pl-3">
                    <p>&ldquo;{f.quote}&rdquo;</p>
                    <footer className="text-muted-foreground mt-1 text-xs tabular-nums">
                      {f.passageId ? passageLabel(f.passageId) : null}
                      {f.heading ? `, section ${f.heading}` : ''}
                    </footer>
                  </blockquote>
                ) : (
                  <span className="text-muted-foreground italic">
                    No passage quoted
                  </span>
                )}
              </Td>
              <Td className={cn(TOP, 'text-muted-foreground')}>
                {f.explanation}
              </Td>
            </Tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  );
}

export default function VerifyPage() {
  const [catalogue, setCatalogue] = useState<CatalogueEntry[] | null>(null);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const [maxClauses, setMaxClauses] = useState(12);
  const [file, setFile] = useState<File | null>(null);
  const [standard, setStandard] = useState<Standard>('IATF16949');
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const elapsed = useElapsedSeconds(running);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/qms/verify')
      .then((res) =>
        res.ok ? res.json() : Promise.reject(new Error(String(res.status))),
      )
      .then((data: { requirements: CatalogueEntry[]; maxClauses: number }) => {
        if (cancelled) return;
        setCatalogue(data.requirements);
        setMaxClauses(data.maxClauses);
      })
      .catch(
        () =>
          !cancelled &&
          setCatalogueError('The requirement list could not be loaded.'),
      );
    return () => {
      cancelled = true;
    };
  }, []);

  const available = useMemo(
    () =>
      (catalogue ?? []).filter(
        (c) => standard === 'IATF16949' || c.standard === 'ISO9001',
      ),
    [catalogue, standard],
  );
  const chosen = useMemo(
    () => available.filter((c) => selected.includes(c.clause)),
    [available, selected],
  );
  // Switching to ISO 9001 drops the IATF-only selections, so the limit counts what is shown
  // and they do not come back unseen when switching back.
  useEffect(() => {
    if (!catalogue) return;
    const shown = new Set(available.map((c) => c.clause));
    setSelected((current) =>
      current.every((c) => shown.has(c))
        ? current
        : current.filter((c) => shown.has(c)),
    );
  }, [available, catalogue]);

  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const visible = needle
      ? available.filter((c) =>
          `${c.clause} ${c.title} ${c.summary}`.toLowerCase().includes(needle),
        )
      : available;
    const byChapter = new Map<string, CatalogueEntry[]>();
    for (const entry of visible)
      byChapter.set(chapterOf(entry.clause), [
        ...(byChapter.get(chapterOf(entry.clause)) ?? []),
        entry,
      ]);
    return [...byChapter.entries()];
  }, [available, filter]);

  const full = chosen.length >= maxClauses;

  function toggle(clause: string) {
    setSelected((current) =>
      current.includes(clause)
        ? current.filter((c) => c !== clause)
        : current.length >= maxClauses
          ? current
          : [...current, clause],
    );
  }

  async function check() {
    setError(null);
    setResult(null);
    if (!file) return setError('Add the procedure to check.');
    if (chosen.length === 0)
      return setError('Select at least one requirement.');
    setRunning(true);
    requestAnimationFrame(() =>
      resultsRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      }),
    );
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('standard', standard);
      form.set('clauses', chosen.map((c) => c.clause).join(','));
      const res = await fetch('/api/qms/verify', {
        method: 'POST',
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as VerifyResult & {
        error?: string;
      };
      if (!res.ok)
        return setError(data.error ?? 'The check failed. Try again.');
      setResult(data);
    } catch {
      setError(
        'The server could not be reached. Check your connection and try again.',
      );
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Document check"
        description="Check a procedure against selected requirements. Every finding quotes the passage it relies on, or says that none was found."
      />
      <PageBody>
        <div className="grid items-start gap-4 pb-8 lg:grid-cols-[26rem_minmax(0,1fr)]">
          <aside
            className="bg-surface grid gap-4 rounded-md border p-4"
            aria-label="Check setup"
          >
            <div className="grid gap-1.5">
              <h2 className="text-sm font-medium">Procedure</h2>
              <Dropzone
                file={file}
                onFile={(next, problem) => {
                  setFile(next);
                  setResult(null);
                  setError(problem ?? null);
                }}
              />
            </div>

            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Standard</legend>
              <div className="grid grid-cols-2 gap-2">
                {STANDARDS.map((s) => (
                  <label
                    key={s.value}
                    className="has-[:checked]:border-primary has-[:focus-visible]:ring-ring flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 has-[:focus-visible]:ring-1"
                  >
                    <input
                      type="radio"
                      name="standard"
                      value={s.value}
                      checked={standard === s.value}
                      onChange={() => setStandard(s.value)}
                      className="accent-primary mt-1"
                    />
                    <span className="grid">
                      <span className="text-sm font-medium">{s.label}</span>
                      <span className="text-muted-foreground text-xs">
                        {s.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <section className="grid gap-2" aria-labelledby="catalogue-title">
              <header className="grid gap-2">
                <h2 id="catalogue-title" className="text-sm font-medium">
                  {standard === 'IATF16949'
                    ? 'IATF 16949 and ISO 9001 requirements'
                    : 'ISO 9001 requirements'}
                  <span className="text-muted-foreground ml-2 font-normal tabular-nums">
                    {available.length}
                  </span>
                </h2>
                <Input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter by clause or topic"
                  aria-label="Filter requirements"
                  className="h-8 text-sm"
                />
                <p className="text-muted-foreground text-xs">
                  Short summaries identified by clause number, written for
                  planning. The standards themselves hold the normative text.
                </p>
              </header>
              {catalogueError ? (
                <div role="alert" className="grid gap-2 px-4 py-3">
                  <p className="text-danger text-sm">{catalogueError}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="justify-self-start"
                    onClick={() => window.location.reload()}
                  >
                    Reload
                  </Button>
                </div>
              ) : catalogue === null ? (
                <div
                  className="grid gap-2 p-4"
                  role="status"
                  aria-busy="true"
                  aria-label="Loading requirements"
                >
                  {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : groups.length === 0 ? (
                <p className="text-muted-foreground px-4 py-6 text-sm">
                  No requirement matches &ldquo;{filter}&rdquo;.
                </p>
              ) : (
                groups.map(([chapter, entries]) => (
                  <fieldset key={chapter} className="rounded-md border">
                    <legend className="sr-only">
                      {chapter} {CHAPTERS[chapter] ?? ''}
                    </legend>
                    <div
                      className="bg-muted/40 text-muted-foreground border-b px-3 py-1 text-xs font-medium"
                      aria-hidden
                    >
                      <span className="tabular-nums">{chapter}</span>{' '}
                      {CHAPTERS[chapter] ?? ''}
                    </div>
                    <ul className="divide-y">
                      {entries.map((c) => {
                        const checked = selected.includes(c.clause);
                        const id = `req-${c.clause}`;
                        return (
                          <li key={c.clause}>
                            <label
                              htmlFor={id}
                              title={c.summary}
                              className={cn(
                                'hover:bg-muted/40 grid cursor-pointer grid-cols-[1rem_4.5rem_1fr] items-center gap-2.5 px-3 py-1.5',
                                checked && 'bg-muted/40',
                                !checked &&
                                  full &&
                                  'cursor-not-allowed opacity-60',
                              )}
                            >
                              <Checkbox
                                id={id}
                                checked={checked}
                                disabled={!checked && full}
                                onCheckedChange={() => toggle(c.clause)}
                                aria-describedby={`${id}-summary`}
                              />
                              <span className="text-muted-foreground text-xs tabular-nums">
                                {c.clause}
                              </span>
                              <span className="flex min-w-0 items-baseline gap-1.5">
                                <span className="text-sm leading-snug">
                                  {c.title}
                                </span>
                                {c.standard === 'IATF16949' ? (
                                  <span className="text-muted-foreground shrink-0 text-xs">
                                    IATF
                                  </span>
                                ) : null}
                                <span id={`${id}-summary`} className="sr-only">
                                  {c.summary}
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ))
              )}
            </section>

            {/* The selection and the button follow the list, pinned to the
                bottom of the view while the list scrolls past. */}
            <div className="bg-surface sticky bottom-0 -mx-4 grid gap-3 border-t px-4 pt-3 pb-4">
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-medium">Selected</h2>
                  <span
                    className={cn(
                      'text-xs tabular-nums',
                      full ? 'text-warning' : 'text-muted-foreground',
                    )}
                  >
                    {chosen.length} selected, up to {maxClauses}
                  </span>
                </div>
                {chosen.length === 0 ? (
                  <p className="text-muted-foreground text-xs">
                    Tick the requirements to check in the list above.
                  </p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {chosen.map((c) => (
                      <li key={c.clause}>
                        <button
                          type="button"
                          onClick={() => toggle(c.clause)}
                          className="bg-muted hover:bg-accent focus-visible:ring-ring inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs tabular-nums focus-visible:ring-1 focus-visible:outline-hidden"
                          aria-label={`Remove ${c.clause} ${c.title}`}
                        >
                          {c.clause}
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      </li>
                    ))}
                    <li>
                      <button
                        type="button"
                        onClick={() => setSelected([])}
                        className="text-muted-foreground hover:text-foreground h-6 px-1 text-xs underline-offset-2 hover:underline"
                      >
                        Clear
                      </button>
                    </li>
                  </ul>
                )}
              </div>

              {error ? (
                <p role="alert" className="text-danger text-sm">
                  {error}
                </p>
              ) : null}

              <div className="grid gap-1.5">
                <Button
                  onClick={() => void check()}
                  disabled={running || !file || chosen.length === 0}
                >
                  {running
                    ? `Checking ${chosen.length} requirements, ${elapsed} s`
                    : chosen.length > 0
                      ? `Check ${chosen.length} requirements`
                      : 'Check'}
                </Button>
              </div>
            </div>
          </aside>

          <div className="grid min-w-0 gap-4">
            <div ref={resultsRef} className="scroll-mt-4" aria-live="polite">
              {running ? (
                <ResultsSkeleton count={chosen.length} />
              ) : result ? (
                <Results result={result} />
              ) : (
                <section
                  className="bg-surface text-muted-foreground grid gap-2 rounded-md border px-5 py-6 text-sm"
                  aria-label="No check yet"
                >
                  <h2 className="text-foreground text-sm font-semibold">
                    No check yet
                  </h2>
                  <ol className="list-decimal space-y-1 pl-5">
                    <li>
                      Drop the procedure to check: PDF, DOCX, TXT or Markdown.
                      It is read in memory and not stored.
                    </li>
                    <li>Pick up to {maxClauses} requirements in the list.</li>
                    <li>
                      Run the check. Each requirement comes back met, partial or
                      missing, with the passage quoted as evidence.
                    </li>
                  </ol>
                </section>
              )}
            </div>
          </div>
        </div>
      </PageBody>
    </>
  );
}

/** Above this length the requirement is clamped to three lines, with a toggle. */
const LONG_REQUIREMENT = 160;

function RequirementText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG_REQUIREMENT;
  return (
    <span className="text-muted-foreground mt-1 block text-xs leading-5">
      <span className={cn('block', long && !open && 'line-clamp-3')}>
        {text}
      </span>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="text-primary font-medium hover:underline"
        >
          {open ? 'Less' : 'More'}
        </button>
      ) : null}
    </span>
  );
}
