'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';

import { FileSearch, FileText, Loader2, Upload, XCircle } from 'lucide-react';

interface CatalogueEntry {
  standard: 'ISO9001' | 'IATF16949';
  clause: string;
  title: string;
  summary: string;
}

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

const STATUS_LABEL: Record<FindingStatus, string> = { met: 'Met', partial: 'Partial', missing: 'Missing', 'needs-review': 'Needs review' };
const STATUS_CLASS: Record<FindingStatus, string> = {
  met: 'border-emerald-600/30 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300',
  partial: 'border-amber-600/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  missing: 'border-destructive/30 bg-destructive/10 text-destructive',
  'needs-review': 'border-border bg-muted text-foreground',
};
const STATUS_ORDER: FindingStatus[] = ['missing', 'needs-review', 'partial', 'met'];

export default function VerifyPage() {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [standard, setStandard] = useState<'ISO9001' | 'IATF16949'>('IATF16949');
  const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([]);
  const [maxClauses, setMaxClauses] = useState(12);
  const [selected, setSelected] = useState<string[]>([]);
  const [result, setResult] = useState<VerifyResult | null>(null);

  useEffect(() => {
    fetch('/api/qms/verify')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { requirements: CatalogueEntry[]; maxClauses: number }) => {
        setCatalogue(data.requirements);
        setMaxClauses(data.maxClauses);
      })
      .catch(() => setError('The requirement list could not be loaded. Reload the page.'));
  }, []);

  const available = useMemo(() => catalogue.filter((c) => standard === 'IATF16949' || c.standard === 'ISO9001'), [catalogue, standard]);

  const toggle = (clause: string) =>
    setSelected((current) => (current.includes(clause) ? current.filter((c) => c !== clause) : current.length >= maxClauses ? current : [...current, clause]));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    if (!file) return setError('Select the procedure to verify.');
    const clauses = selected.filter((c) => available.some((a) => a.clause === c));
    if (clauses.length === 0) return setError('Select at least one clause.');

    startTransition(async () => {
      try {
        const formData = new FormData();
        formData.set('file', file);
        formData.set('standard', standard);
        formData.set('clauses', clauses.join(','));
        const res = await fetch('/api/qms/verify', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Verification failed.');
          return;
        }
        setResult(data);
      } catch {
        setError('The server could not be reached. Check your connection and try again.');
      }
    });
  };

  const findings = result ? [...result.findings].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)) : [];

  return (
    <div className="flex flex-1 flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Verify a procedure</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Check a procedure against selected requirements. Each finding quotes the passage it relies on; the file is read in memory and not stored.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Requirements are short summaries for planning, identified by clause number. Refer to the standards themselves for the normative text.</p>
      </div>

      <form onSubmit={handleSubmit} className="grid gap-6 rounded-lg border bg-card p-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-4">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed px-6 py-8 text-center hover:bg-muted/40 focus-within:ring-2 focus-within:ring-ring">
            {file ? <FileText className="h-8 w-8 text-foreground" aria-hidden /> : <Upload className="h-8 w-8 text-muted-foreground" aria-hidden />}
            <span className="text-sm font-medium">{file ? file.name : 'Select a PDF, DOCX, TXT or MD file'}</span>
            {file && <span className="text-xs text-muted-foreground tabular-nums">{(file.size / 1024).toFixed(1)} KB, click to change</span>}
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md"
              className="sr-only"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setResult(null);
              }}
            />
          </label>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Standard</legend>
            <div className="flex gap-4 text-sm">
              {(['IATF16949', 'ISO9001'] as const).map((s) => (
                <label key={s} className="flex items-center gap-2">
                  <input type="radio" name="standard" value={s} checked={standard === s} onChange={() => setStandard(s)} />
                  {s === 'IATF16949' ? 'IATF 16949 (includes ISO 9001)' : 'ISO 9001'}
                </label>
              ))}
            </div>
          </fieldset>

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isPending || !file || selected.length === 0}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileSearch className="h-4 w-4" aria-hidden />}
            {isPending ? `Checking ${selected.length} requirements` : 'Verify'}
          </button>
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium">
            Requirements <span className="text-muted-foreground tabular-nums">({selected.length} of at most {maxClauses})</span>
          </legend>
          <div className="max-h-80 overflow-y-auto rounded-md border">
            {available.map((c) => (
              <label key={c.clause} className="flex cursor-pointer items-start gap-3 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/40">
                <input type="checkbox" className="mt-1" checked={selected.includes(c.clause)} onChange={() => toggle(c.clause)} disabled={!selected.includes(c.clause) && selected.length >= maxClauses} />
                <span className="w-20 shrink-0 font-mono text-xs leading-6 tabular-nums">{c.clause}</span>
                <span>
                  <span className="font-medium">{c.title}</span>
                  <span className="block text-xs text-muted-foreground">{c.summary}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      {result && (
        <section aria-labelledby="results" className="rounded-lg border bg-card">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b px-6 py-4">
            <h2 id="results" className="text-lg font-semibold">
              {result.fileName}
            </h2>
            <p className="text-sm text-muted-foreground tabular-nums">
              {STATUS_ORDER.map((s) => `${result.summary[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(', ')} across {result.passages} passages, model {result.model}
            </p>
          </header>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-6 py-2 font-medium">Clause</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Evidence</th>
                <th className="px-6 py-2 font-medium">Assessment</th>
              </tr>
            </thead>
            <tbody>
              {findings.map((f) => (
                <tr key={f.clause} className="border-b align-top last:border-b-0">
                  <td className="px-6 py-3">
                    <span className="font-mono text-xs tabular-nums">{f.clause}</span>
                    <span className="block font-medium">{f.title}</span>
                  </td>
                  <td className="px-3 py-3">
                    <span className={`inline-flex rounded border px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[f.status]}`}>{STATUS_LABEL[f.status]}</span>
                  </td>
                  <td className="max-w-md px-3 py-3">
                    {f.quote ? (
                      <blockquote className="border-l-2 pl-3">
                        <p>{f.quote}</p>
                        <footer className="mt-1 text-xs text-muted-foreground">
                          {f.passageId}
                          {f.heading ? `, ${f.heading}` : ''}
                        </footer>
                      </blockquote>
                    ) : (
                      <span className="text-muted-foreground">No passage</span>
                    )}
                  </td>
                  <td className="px-6 py-3 text-muted-foreground">{f.explanation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
