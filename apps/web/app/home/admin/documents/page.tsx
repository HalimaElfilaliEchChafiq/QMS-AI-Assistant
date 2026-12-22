'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from 'react';

import { Plus } from 'lucide-react';

import { Button } from '@kit/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';
import { cn } from '@kit/ui/utils';

import {
  FilterBar,
  FilterSummary,
  SearchField,
} from '~/components/quality/filter-bar';
import { formatDate, relativeDue, todayIso } from '~/components/quality/format';
import { LevelPill, StatusPill, humanise } from '~/components/quality/pills';
import { Segmented } from '~/components/quality/segmented';
import {
  DataTable,
  HeadRow,
  SortTh,
  SpanRow,
  Td,
  Th,
  Tr,
  nextSort,
} from '~/components/quality/table';

type Criticality = 'low' | 'medium' | 'high';

interface QmsDocument {
  id: string;
  title: string;
  criticality: Criticality;
  doc_type: string | null;
  version: string | null;
  owner: string | null;
  site: string | null;
  language: string | null;
  source: string;
  ingestion_status: 'pending' | 'processing' | 'indexed' | 'failed';
  chunk_count: number | null;
  ingestion_error: string | null;
  review_due: string | null;
}

const CRITICALITIES: { value: Criticality; label: string; reads: string }[] = [
  { value: 'low', label: 'Low', reads: 'Every signed-in user can read it' },
  { value: 'medium', label: 'Medium', reads: 'Medium and high clearance' },
  { value: 'high', label: 'High', reads: 'High clearance only' },
];
const RANK: Record<Criticality, number> = { low: 0, medium: 1, high: 2 };
/** Documents due for review within this many days are flagged. */
const REVIEW_WARNING_DAYS = 30;
const DAY_MS = 86_400_000;

/** Splits "PR-QA-07 Measurement System Analysis" into its document code and title. */
function splitCode(title: string): { code: string | null; name: string } {
  const match = /^([A-Z]{2,4}(?:-[A-Z0-9]+)+)\s+(.+)$/.exec(title);
  return match
    ? { code: match[1]!, name: match[2]! }
    : { code: null, name: title };
}

function daysUntil(iso: string, today: string): number {
  return Math.round(
    (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      DAY_MS,
  );
}

type SortKey = 'title' | 'type' | 'criticality' | 'owner' | 'review';

function CriticalityField({
  value,
  onChange,
}: {
  value: Criticality | '';
  onChange: (value: Criticality) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Criticality</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {CRITICALITIES.map((c) => (
          <label
            key={c.value}
            className="has-[:checked]:border-primary has-[:focus-visible]:ring-ring flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 has-[:focus-visible]:ring-1"
          >
            <input
              type="radio"
              name="criticality"
              value={c.value}
              checked={value === c.value}
              onChange={() => onChange(c.value)}
              className="accent-primary mt-1"
            />
            <span className="grid gap-0.5">
              <span className="text-sm font-medium">{c.label}</span>
              <span className="text-muted-foreground text-xs">{c.reads}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Field({
  label,
  name,
  defaultValue,
  placeholder,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  placeholder?: string;
}) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <Input
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="h-9"
      />
    </label>
  );
}

function UploadDialog({
  onClose,
  onUploaded,
}: {
  onClose: () => void;
  onUploaded: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [criticality, setCriticality] = useState<Criticality | ''>('');

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return setError('Choose a file to upload.');
    if (!criticality) return setError('Choose who may read the document.');
    setError(null);
    const form = new FormData(e.currentTarget);
    form.set('file', file);
    form.set('criticality', criticality);
    form.set('language', 'en');
    startTransition(async () => {
      try {
        const res = await fetch('/api/admin/documents', {
          method: 'POST',
          body: form,
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) return setError(data.error ?? 'The upload failed.');
        onUploaded();
      } catch {
        setError('The server could not be reached. Try again.');
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Upload document</DialogTitle>
          <DialogDescription>
            PDF, DOCX, TXT or Markdown, up to 20 MB. It is indexed at once and
            becomes searchable for the people cleared to read it.
          </DialogDescription>
        </DialogHeader>
        <form id="upload-document" onSubmit={submit} className="grid gap-4">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">File</span>
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="file:bg-muted file:text-foreground text-muted-foreground block w-full rounded-md border text-sm file:mr-3 file:border-0 file:px-3 file:py-2 file:text-sm file:font-medium"
            />
          </label>
          <CriticalityField value={criticality} onChange={setCriticality} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Title"
              name="title"
              placeholder="Taken from the file name if empty"
            />
            <Field
              label="Type"
              name="doc_type"
              placeholder="Procedure, work instruction"
            />
            <Field label="Version" name="version" defaultValue="1" />
            <Field
              label="Owner"
              name="owner"
              placeholder="Role responsible for the document"
            />
          </div>
          {error ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="upload-document" disabled={pending}>
            {pending ? 'Uploading and indexing...' : 'Upload and index'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Document types that are records: kept as evidence, never revised on a review cycle. */
const RECORD_TYPES = new Set([
  'complaint',
  'audit_report',
  'management_review',
  'agreement',
]);

function EditDialog({
  doc,
  onClose,
  onSaved,
}: {
  doc: QmsDocument;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [criticality, setCriticality] = useState<Criticality | ''>(
    doc.criticality,
  );

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body: Record<string, string> = {
      criticality: criticality || doc.criticality,
    };
    for (const [key, value] of new FormData(e.currentTarget).entries()) {
      if (typeof value === 'string' && key !== 'criticality' && value.trim())
        body[key] = value.trim();
    }
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch(`/api/admin/documents/${doc.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok)
          return setError(data.error ?? 'The changes could not be saved.');
        onSaved();
      } catch {
        setError('The server could not be reached. Try again.');
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit document</DialogTitle>
          <DialogDescription>
            Changing the criticality changes who can read the document and its
            passages at once.
          </DialogDescription>
        </DialogHeader>
        <form id="edit-document" onSubmit={submit} className="grid gap-4">
          <Field label="Title" name="title" defaultValue={doc.title} />
          <CriticalityField value={criticality} onChange={setCriticality} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Type"
              name="doc_type"
              defaultValue={doc.doc_type ?? ''}
            />
            <Field
              label="Version"
              name="version"
              defaultValue={doc.version ?? ''}
            />
            <Field label="Owner" name="owner" defaultValue={doc.owner ?? ''} />
            <Field label="Site" name="site" defaultValue={doc.site ?? ''} />
          </div>
          {error ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-document" disabled={pending}>
            {pending ? 'Saving...' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IndexStatus({
  doc,
  onReindex,
  busy,
}: {
  doc: QmsDocument;
  onReindex: () => void;
  busy: boolean;
}) {
  if (doc.ingestion_status === 'indexed') {
    return (
      <span className="text-muted-foreground text-xs tabular-nums">
        {doc.chunk_count ?? 0} passages
      </span>
    );
  }
  if (doc.ingestion_status === 'failed') {
    return (
      <span className="flex items-center gap-2">
        <span title={doc.ingestion_error ?? undefined}>
          <StatusPill tone="danger">Not indexed</StatusPill>
        </span>
        {doc.source === 'manual' ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            onClick={onReindex}
            disabled={busy}
          >
            {busy ? 'Indexing...' : 'Re-index'}
          </Button>
        ) : null}
      </span>
    );
  }
  return (
    <StatusPill tone="info">
      {doc.ingestion_status === 'processing' ? 'Indexing' : 'Queued'}
    </StatusPill>
  );
}

export default function AdminDocumentsPage() {
  const [documents, setDocuments] = useState<QmsDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState<Criticality | 'all'>('all');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [sort, setSort] = useState<{
    key: SortKey;
    direction: 'asc' | 'desc';
  } | null>({ key: 'title', direction: 'asc' });
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<QmsDocument | null>(null);
  const [reindexing, setReindexing] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [today] = useState(() => todayIso());

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/documents');
      const data = (await res.json().catch(() => ({}))) as {
        documents?: QmsDocument[];
        error?: string;
      };
      if (!res.ok)
        return setLoadError(data.error ?? 'Documents could not be loaded.');
      setDocuments(data.documents ?? []);
    } catch {
      setLoadError('The server could not be reached.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchDocuments();
  }, [fetchDocuments]);

  async function reindex(doc: QmsDocument) {
    setReindexing(doc.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/documents/${doc.id}/reindex`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setNotice(
        res.ok
          ? { tone: 'success', text: `${doc.title} was indexed again.` }
          : { tone: 'danger', text: data.error ?? 'Re-indexing failed.' },
      );
      await fetchDocuments();
    } catch {
      setNotice({ tone: 'danger', text: 'The server could not be reached.' });
    } finally {
      setReindexing(null);
    }
  }

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = documents.filter(
      (d) =>
        (level === 'all' || d.criticality === level) &&
        (!overdueOnly || (d.review_due !== null && d.review_due < today)) &&
        (!q ||
          [d.title, d.doc_type, d.owner].some((v) =>
            (v ?? '').toLowerCase().includes(q),
          )),
    );
    if (!sort) return filtered;
    const factor = sort.direction === 'asc' ? 1 : -1;
    const compare = (a: QmsDocument, b: QmsDocument): number => {
      if (sort.key === 'criticality')
        return RANK[a.criticality] - RANK[b.criticality];
      if (sort.key === 'type')
        return (a.doc_type ?? '~').localeCompare(b.doc_type ?? '~');
      if (sort.key === 'owner')
        return (a.owner ?? '~').localeCompare(b.owner ?? '~');
      if (sort.key === 'review')
        return (a.review_due ?? '9999').localeCompare(b.review_due ?? '9999');
      return a.title.localeCompare(b.title);
    };
    return [...filtered].sort(
      (a, b) => factor * compare(a, b) || a.title.localeCompare(b.title),
    );
  }, [documents, level, overdueOnly, query, sort, today]);

  const counts = useMemo(() => {
    const by = (c: Criticality) =>
      documents.filter((d) => d.criticality === c).length;
    const overdue = documents.filter(
      (d) => d.review_due && d.review_due < today,
    ).length;
    const failed = documents.filter(
      (d) => d.ingestion_status === 'failed',
    ).length;
    return {
      low: by('low'),
      medium: by('medium'),
      high: by('high'),
      overdue,
      failed,
    };
  }, [documents, today]);

  const directionOf = (key: SortKey) =>
    sort?.key === key ? sort.direction : null;

  return (
    <>
      <PageHeader
        title="Documents"
        description="Controlled QMS documents, who may read them, and when each is due for review."
      >
        <Button size="sm" onClick={() => setUploading(true)}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          Upload document
        </Button>
      </PageHeader>
      <PageBody>
        <div className="flex flex-col gap-3 pb-8">
          <FilterBar>
            <SearchField
              label="Search documents"
              placeholder="Search title, type or owner"
              value={query}
              onChange={setQuery}
            />
            <Segmented
              label="Criticality"
              value={level}
              onChange={setLevel}
              options={(['all', 'high', 'medium', 'low'] as const).map(
                (value) => ({
                  value,
                  label:
                    value === 'all'
                      ? `All ${documents.length}`
                      : `${humanise(value)} ${counts[value]}`,
                }),
              )}
            />
            <Segmented
              label="Review"
              value={overdueOnly ? 'overdue' : 'any'}
              onChange={(v) => setOverdueOnly(v === 'overdue')}
              options={[
                { value: 'any', label: 'Any review date' },
                { value: 'overdue', label: `Overdue ${counts.overdue}` },
              ]}
            />
            <FilterSummary>
              {loading
                ? ' '
                : [
                    `${rows.length} of ${documents.length} documents`,
                    counts.failed ? `${counts.failed} not indexed` : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
            </FilterSummary>
          </FilterBar>

          {notice ? (
            <p
              role="status"
              className={cn(
                'rounded-md border px-3 py-2 text-sm',
                notice.tone === 'success'
                  ? 'bg-success-subtle text-success border-success/30'
                  : 'bg-danger-subtle text-danger border-danger/30',
              )}
            >
              {notice.text}
            </p>
          ) : null}

          <section
            className="bg-surface rounded-md border"
            aria-label="Documents"
          >
            <DataTable>
              <HeadRow>
                <SortTh
                  label="Document"
                  direction={directionOf('title')}
                  onSort={() => setSort((s) => nextSort(s, 'title'))}
                />
                <SortTh
                  label="Type"
                  direction={directionOf('type')}
                  onSort={() => setSort((s) => nextSort(s, 'type'))}
                  className="w-40"
                />
                <SortTh
                  label="Criticality"
                  direction={directionOf('criticality')}
                  onSort={() => setSort((s) => nextSort(s, 'criticality'))}
                  className="w-32"
                />
                <Th align="right" className="w-16">
                  Version
                </Th>
                <SortTh
                  label="Owner"
                  direction={directionOf('owner')}
                  onSort={() => setSort((s) => nextSort(s, 'owner'))}
                  className="w-56"
                />
                <SortTh
                  label="Review due"
                  direction={directionOf('review')}
                  onSort={() => setSort((s) => nextSort(s, 'review'))}
                  className="w-36"
                />
                <Th className="w-40">Index</Th>
                <Th align="right" className="w-16">
                  <span className="sr-only">Actions</span>
                </Th>
              </HeadRow>
              <tbody>
                {loading ? (
                  <SpanRow colSpan={8}>
                    <div
                      className="grid gap-2"
                      aria-busy="true"
                      aria-label="Loading documents"
                    >
                      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                        <Skeleton key={i} className="h-6 w-full" />
                      ))}
                    </div>
                  </SpanRow>
                ) : loadError ? (
                  <SpanRow colSpan={8}>
                    <div
                      role="alert"
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="text-danger">{loadError}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void fetchDocuments()}
                      >
                        Retry
                      </Button>
                    </div>
                  </SpanRow>
                ) : rows.length === 0 ? (
                  <SpanRow colSpan={8}>
                    <div className="text-muted-foreground grid justify-items-center gap-3 py-6 text-sm">
                      {documents.length === 0 ? (
                        <>
                          <p>
                            No document yet. Upload the quality manual and
                            procedures to make them searchable.
                          </p>
                          <Button size="sm" onClick={() => setUploading(true)}>
                            Upload document
                          </Button>
                        </>
                      ) : (
                        <p>No document matches these filters.</p>
                      )}
                    </div>
                  </SpanRow>
                ) : (
                  rows.map((doc) => {
                    const { code, name } = splitCode(doc.title);
                    const left = doc.review_due
                      ? daysUntil(doc.review_due, today)
                      : null;
                    return (
                      <Tr key={doc.id} className="group/row h-14">
                        <Td>
                          <span className="flex min-w-0 items-baseline gap-2">
                            {code ? (
                              <span className="text-muted-foreground w-24 shrink-0 text-sm">
                                {code}
                              </span>
                            ) : null}
                            <span className="truncate font-medium">{name}</span>
                          </span>
                        </Td>
                        <Td className="text-muted-foreground">
                          {doc.doc_type ? humanise(doc.doc_type) : 'Not set'}
                        </Td>
                        <Td>
                          <LevelPill level={doc.criticality} />
                        </Td>
                        <Td
                          align="right"
                          className="text-muted-foreground tabular-nums"
                        >
                          {doc.version ?? ''}
                        </Td>
                        <Td className="text-muted-foreground truncate">
                          {doc.owner ?? 'Not set'}
                        </Td>
                        <Td className="whitespace-nowrap">
                          {doc.review_due && left !== null ? (
                            <span className="grid leading-tight">
                              <span className="tabular-nums">
                                {formatDate(doc.review_due)}
                              </span>
                              <span
                                className={cn(
                                  'text-xs tabular-nums',
                                  left < 0
                                    ? 'text-danger'
                                    : left <= REVIEW_WARNING_DAYS
                                      ? 'text-warning'
                                      : 'text-muted-foreground',
                                )}
                              >
                                {relativeDue(left)}
                              </span>
                            </span>
                          ) : RECORD_TYPES.has(doc.doc_type ?? '') ? (
                            <span
                              className="text-muted-foreground pl-1"
                              title="Records are kept as evidence, not revised on a review cycle"
                            >
                              <span aria-hidden>{'\u2014'}</span>
                              <span className="sr-only">
                                Record, no review cycle
                              </span>
                            </span>
                          ) : (
                            <span className="text-warning">Not scheduled</span>
                          )}
                        </Td>
                        <Td>
                          <IndexStatus
                            doc={doc}
                            onReindex={() => void reindex(doc)}
                            busy={reindexing === doc.id}
                          />
                        </Td>
                        <Td align="right">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                            onClick={() => setEditing(doc)}
                            aria-label={`Edit ${doc.title}`}
                          >
                            Edit
                          </Button>
                        </Td>
                      </Tr>
                    );
                  })
                )}
              </tbody>
            </DataTable>
          </section>
        </div>

        {uploading ? (
          <UploadDialog
            onClose={() => setUploading(false)}
            onUploaded={() => {
              setUploading(false);
              setNotice({
                tone: 'success',
                text: 'The document was uploaded and indexed.',
              });
              void fetchDocuments();
            }}
          />
        ) : null}
        {editing ? (
          <EditDialog
            doc={editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void fetchDocuments();
            }}
          />
        ) : null}
      </PageBody>
    </>
  );
}
