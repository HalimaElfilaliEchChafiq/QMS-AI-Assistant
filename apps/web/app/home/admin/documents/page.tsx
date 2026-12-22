'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';

import {
  CheckCircle2,
  Edit,
  FileUp,
  Loader2,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';

import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

// ─── Types ───────────────────────────────────────────────────────────────────
type CriticalityLevel = 'low' | 'medium' | 'high';

interface Document {
  id: string;
  title: string;
  file_path: string;
  criticality: CriticalityLevel;
  doc_type: string | null;
  version: string | null;
  owner: string | null;
  site: string | null;
  language: string | null;
  source: string;
  ingested_at: string | null;
  updated_at: string | null;
}

// ─── Badge helpers ───────────────────────────────────────────────────────────
const criticalityColors: Record<CriticalityLevel, string> = {
  low: 'bg-success-subtle text-success  border-success/30',
  medium: 'bg-warning-subtle text-warning  border-warning/30',
  high: 'bg-danger-subtle text-danger  border-danger/30',
};

function CriticalityBadge({ level }: { level: CriticalityLevel }) {
  return (
    <span
      className={`inline-flex items-center rounded-sm px-1.5 py-0.5 text-xs font-medium capitalize ${criticalityColors[level]}`}
    >
      {level}
    </span>
  );
}

// ─── Upload Form ─────────────────────────────────────────────────────────────
function DocumentUploadForm({
  onSuccess,
  onCancel,
}: {
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [criticality, setCriticality] = useState<string>('');

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!criticality) {
      setError('Criticality is required');
      return;
    }
    if (!file) {
      setError('Please select a file');
      return;
    }

    const formData = new FormData(e.currentTarget);
    formData.set('file', file);
    formData.set('criticality', criticality);

    startTransition(async () => {
      try {
        const res = await fetch('/api/admin/documents', {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Upload failed');
          return;
        }
        onSuccess();
      } catch {
        setError('Network error');
      }
    });
  };

  return (
    <div className="border-border/60 bg-card rounded-md border p-6">
      <div className="mb-6 flex items-center justify-between">
        <h3 className="text-lg font-semibold">Upload New Document</h3>
        <button
          onClick={onCancel}
          className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-lg p-1.5 transition-colors"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* File upload */}
        <div>
          <label className="mb-2 block text-sm font-medium">
            File <span className="text-danger">*</span>
          </label>
          <label className="border-border/60 bg-muted/30 hover:border-primary/50 hover:bg-muted/50 flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 transition-colors">
            <Upload className="text-muted-foreground h-8 w-8" />
            <span className="text-muted-foreground text-sm">
              {file ? file.name : 'Click to select PDF, DOCX, TXT, or MD'}
            </span>
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
        </div>

        {/* Criticality — REQUIRED, no default */}
        <div>
          <label className="mb-2 block text-sm font-medium">
            Criticality <span className="text-danger">*</span>
          </label>
          <div className="flex gap-3">
            {(['low', 'medium', 'high'] as const).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => setCriticality(level)}
                className={`flex-1 rounded-lg border-2 px-4 py-2.5 text-sm font-medium capitalize transition-all ${
                  criticality === level
                    ? `${criticalityColors[level]} border-current`
                    : 'border-border/40 text-muted-foreground hover:border-border'
                }`}
              >
                {level}
              </button>
            ))}
          </div>
        </div>

        {/* Metadata fields */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Title</label>
            <input
              name="title"
              type="text"
              placeholder="Auto-detected from filename"
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">
              Document Type
            </label>
            <input
              name="doc_type"
              type="text"
              placeholder="e.g. Procedure, Work instruction"
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Version</label>
            <input
              name="version"
              type="text"
              defaultValue="v1"
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Owner</label>
            <input
              name="owner"
              type="text"
              placeholder="Document owner"
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Site</label>
            <input
              name="site"
              type="text"
              placeholder="Site name"
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Language</label>
            <input
              name="language"
              type="text"
              defaultValue="fr"
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>
        </div>

        {error && (
          <p className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="border-border/60 text-muted-foreground hover:bg-muted rounded-lg border px-4 py-2 text-sm font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isPending}
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold transition-all disabled:opacity-50"
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileUp className="h-4 w-4" />
            )}
            Upload & Ingest
          </button>
        </div>
      </form>
    </div>
  );
}

// ─── Edit Dialog ─────────────────────────────────────────────────────────────
function DocumentEditDialog({
  doc,
  onClose,
  onSaved,
}: {
  doc: Document;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);

    const body: Record<string, string> = {};
    for (const [key, val] of fd.entries()) {
      if (typeof val === 'string' && val.trim()) body[key] = val.trim();
    }

    startTransition(async () => {
      try {
        const res = await fetch(`/api/admin/documents/${doc.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Update failed');
          return;
        }
        onSaved();
      } catch {
        setError('Network error');
      }
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="border-border/60 bg-card mx-4 w-full max-w-lg rounded-md border p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Edit Document Metadata</h3>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-lg p-1.5 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Title</label>
            <input
              name="title"
              type="text"
              defaultValue={doc.title}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">
              Criticality
            </label>
            <select
              name="criticality"
              defaultValue={doc.criticality}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
            >
              <option value="low">LOW</option>
              <option value="medium">MEDIUM</option>
              <option value="high">HIGH</option>
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium">Type</label>
              <input
                name="doc_type"
                type="text"
                defaultValue={doc.doc_type || ''}
                className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">
                Version
              </label>
              <input
                name="version"
                type="text"
                defaultValue={doc.version || ''}
                className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">Owner</label>
              <input
                name="owner"
                type="text"
                defaultValue={doc.owner || ''}
                className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">Site</label>
              <input
                name="site"
                type="text"
                defaultValue={doc.site || ''}
                className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">Language</label>
            <input
              name="language"
              type="text"
              defaultValue={doc.language || ''}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1"
            />
          </div>

          {error && (
            <p className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="border-border/60 text-muted-foreground hover:bg-muted rounded-lg border px-4 py-2 text-sm font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold transition-all disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Main Page Component ─────────────────────────────────────────────────────
export default function AdminDocumentsPage() {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [showUpload, setShowUpload] = useState(false);
  const [editingDoc, setEditingDoc] = useState<Document | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/documents');
      const data = await res.json();
      if (res.ok) {
        setDocuments(data.documents || []);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const filtered = documents.filter(
    (d) =>
      d.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.doc_type || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.owner || '').toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="Documents"
        description="Upload procedures and set the criticality that decides who can read them."
      >
        <button
          onClick={() => setShowUpload(!showUpload)}
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-all"
        >
          <Plus className="h-4 w-4" />
          Upload document
        </button>
      </PageHeader>
      <PageBody>
        <div className="mb-8 flex flex-col gap-4">
          {/* Upload form (toggleable) */}
          {showUpload && (
            <DocumentUploadForm
              onSuccess={() => {
                setShowUpload(false);
                fetchDocuments();
              }}
              onCancel={() => setShowUpload(false)}
            />
          )}

          {/* Stats */}
          <div className="grid gap-4 sm:grid-cols-4">
            {[
              {
                label: 'Documents',
                value: documents.length,
                color: 'text-foreground',
              },
              {
                label: 'Low criticality',
                value: documents.filter((d) => d.criticality === 'low').length,
                color: 'text-success ',
              },
              {
                label: 'Medium criticality',
                value: documents.filter((d) => d.criticality === 'medium')
                  .length,
                color: 'text-warning ',
              },
              {
                label: 'High criticality',
                value: documents.filter((d) => d.criticality === 'high').length,
                color: 'text-danger ',
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="border-border/40 bg-card/50 rounded-md border p-4"
              >
                <p className="text-muted-foreground text-xs font-medium">
                  {stat.label}
                </p>
                <p className={`mt-1 text-2xl font-bold ${stat.color}`}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search documents by title, type, owner…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border py-2.5 pr-4 pl-10 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>

          {/* Documents table */}
          <div className="border-border/40 bg-card overflow-hidden rounded-md border">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-border/40 bg-muted/30 border-b">
                    <th className="px-4 py-3 text-left font-semibold">Title</th>
                    <th className="px-4 py-3 text-left font-semibold">
                      Criticality
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold md:table-cell">
                      Type
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold lg:table-cell">
                      Version
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold lg:table-cell">
                      Owner
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold xl:table-cell">
                      Source
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold xl:table-cell">
                      Ingested
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-4">
                        <div
                          className="flex flex-col gap-2"
                          aria-label="Loading"
                        >
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-6 w-4/5" />
                        </div>
                      </td>
                    </tr>
                  ) : filtered.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="text-muted-foreground px-4 py-12 text-center"
                      >
                        <FileUp className="mx-auto h-8 w-8 opacity-40" />
                        <p className="mt-2 font-medium">No documents found</p>
                        <p className="text-xs">
                          Upload your first document to get started.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filtered.map((doc) => (
                      <tr
                        key={doc.id}
                        className="border-border/20 hover:bg-muted/20 border-b transition-colors"
                      >
                        <td className="px-4 py-3 font-medium">{doc.title}</td>
                        <td className="px-4 py-3">
                          <CriticalityBadge level={doc.criticality} />
                        </td>
                        <td className="text-muted-foreground hidden px-4 py-3 md:table-cell">
                          {doc.doc_type ? doc.doc_type.replace(/_/g, ' ') : '—'}
                        </td>
                        <td className="text-muted-foreground hidden px-4 py-3 lg:table-cell">
                          {doc.version || '—'}
                        </td>
                        <td className="text-muted-foreground hidden px-4 py-3 lg:table-cell">
                          {doc.owner || '—'}
                        </td>
                        <td className="hidden px-4 py-3 xl:table-cell">
                          <span className="bg-muted rounded px-2 py-0.5 text-xs font-medium">
                            {doc.source}
                          </span>
                        </td>
                        <td className="text-muted-foreground hidden px-4 py-3 text-xs xl:table-cell">
                          {doc.ingested_at
                            ? new Date(doc.ingested_at).toLocaleDateString(
                                'en-GB',
                                {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                },
                              )
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => setEditingDoc(doc)}
                            className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
                          >
                            <Edit className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Edit dialog */}
          {editingDoc && (
            <DocumentEditDialog
              doc={editingDoc}
              onClose={() => setEditingDoc(null)}
              onSaved={() => {
                setEditingDoc(null);
                fetchDocuments();
              }}
            />
          )}
        </div>
      </PageBody>
    </>
  );
}
