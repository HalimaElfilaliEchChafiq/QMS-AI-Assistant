'use client';

import { useCallback, useEffect, useState } from 'react';

import {
  AlertCircle,
  Check,
  CheckCircle2,
  FolderSync,
  Loader2,
  RefreshCcw,
  Server,
  Shield,
  XCircle,
} from 'lucide-react';

import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

/**
 * -------------------------------------------------------
 * Admin SharePoint Page
 *
 * Allows administrators to:
 *   - View SharePoint configuration status
 *   - Test the connection to SharePoint
 *   - Launch manual synchronization
 *   - View sync results and criticality mapping
 *
 * Protected by the admin layout (requireAdmin).
 * -------------------------------------------------------
 */

interface EnvStatus {
  SHAREPOINT_TENANT_ID: boolean;
  SHAREPOINT_CLIENT_ID: boolean;
  SHAREPOINT_CLIENT_SECRET: boolean;
  SHAREPOINT_SITE_ID: boolean;
  SHAREPOINT_DRIVE_ID: boolean;
}

interface ConfigStatus {
  configured: boolean;
  syncedDocuments: number;
  audiencePolicy: { orgWideGroups: string[] };
  criticalityDescription: string[];
  envStatus: EnvStatus;
}

interface SyncResult {
  totalFiles: number;
  newFiles: number;
  updatedFiles: number;
  skippedFiles: number;
  criticalityChanges: number;
  removedFiles: number;
  duplicatesRemoved: number;
  errors: Array<{ fileName: string; error: string }>;
}

export default function SharePointAdminPage() {
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    fileCount?: number;
  } | null>(null);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // ── Load configuration status ──────────────────────────────────────────────
  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/sharepoint/config');
      const data = await res.json();
      if (res.ok) {
        setConfig(data as ConfigStatus);
      } else {
        setError(data.error || 'Failed to load configuration');
      }
    } catch {
      setError('Network error loading configuration');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  // ── Test connection ────────────────────────────────────────────────────────
  const handleTestConnection = useCallback(async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/sharepoint/config', {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        setTestResult(data);
      } else {
        setTestResult({
          success: false,
          message: data.error || 'Connection test failed',
        });
      }
    } catch {
      setTestResult({
        success: false,
        message: 'Network error during connection test',
      });
    } finally {
      setTesting(false);
    }
  }, []);

  // ── Launch sync ────────────────────────────────────────────────────────────
  const handleSync = useCallback(async () => {
    setSyncing(true);
    setSyncResult(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/sharepoint/sync', {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.result) {
        setSyncResult(data.result as SyncResult);
        // Refresh config to update document count
        loadConfig();
      } else {
        setError(data.error || 'Synchronization failed');
      }
    } catch {
      setError('Network error during synchronization');
    } finally {
      setSyncing(false);
    }
  }, [loadConfig]);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <PageBody>
        <div
          className="flex max-w-4xl flex-col gap-4"
          aria-label="Loading SharePoint settings"
        >
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-40 w-full" />
        </div>
      </PageBody>
    );
  }

  return (
    <>
      <PageHeader
        title="SharePoint"
        description="Connect a SharePoint document library and keep it in sync."
      />
      <PageBody>
        <div className="mb-8 flex max-w-4xl flex-col gap-4">
          {/* Error banner */}
          {error && (
            <div className="border-danger/30 bg-danger-subtle text-danger flex items-center gap-2 rounded-lg border px-4 py-3 text-sm">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Configuration status */}
          <div className="border-border/50 bg-card rounded-md border">
            <div className="border-border/30 flex items-center gap-2 border-b px-5 py-3.5">
              <Server className="text-muted-foreground h-4 w-4" />
              <h2 className="text-sm font-semibold">Configuration status</h2>
              <div className="flex-1" />
              {config?.configured ? (
                <span className="bg-success-subtle text-success flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium">
                  <Check className="h-3 w-3" />
                  Configured
                </span>
              ) : (
                <span className="bg-warning-subtle text-warning flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium">
                  <AlertCircle className="h-3 w-3" />
                  Not configured
                </span>
              )}
            </div>

            <div className="space-y-3 p-5">
              <p className="text-muted-foreground text-xs">
                Set these environment variables in{' '}
                <code className="bg-muted rounded px-1 py-0.5 text-[11px]">
                  .env.local
                </code>{' '}
                to enable SharePoint integration:
              </p>

              <div className="grid gap-1.5">
                {config?.envStatus &&
                  Object.entries(config.envStatus).map(([key, isSet]) => (
                    <div
                      key={key}
                      className="bg-muted/40 flex items-center gap-2 rounded-md px-3 py-1.5"
                    >
                      {isSet ? (
                        <CheckCircle2 className="text-success h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="text-danger h-3.5 w-3.5" />
                      )}
                      <code className="text-xs">{key}</code>
                      <span className="text-muted-foreground text-[10px]">
                        {isSet ? 'Set' : 'Missing'}
                      </span>
                    </div>
                  ))}
              </div>

              {config && (
                <p className="text-muted-foreground text-xs">
                  Synced documents:{' '}
                  <span className="text-foreground font-semibold">
                    {config.syncedDocuments}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Connection test */}
          <div className="border-border/50 bg-card rounded-md border">
            <div className="border-border/30 flex items-center gap-2 border-b px-5 py-3.5">
              <RefreshCcw className="text-muted-foreground h-4 w-4" />
              <h2 className="text-sm font-semibold">Connection test</h2>
            </div>

            <div className="space-y-3 p-5">
              <button
                onClick={handleTestConnection}
                disabled={testing || !config?.configured}
                className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all disabled:cursor-not-allowed disabled:opacity-50"
              >
                {testing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Testing…
                  </>
                ) : (
                  <>
                    <RefreshCcw className="h-4 w-4" />
                    Test connection
                  </>
                )}
              </button>

              {testResult && (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${
                    testResult.success
                      ? 'border-success/30 bg-success-subtle text-success'
                      : 'border-danger/30 bg-danger-subtle text-danger'
                  }`}
                >
                  {testResult.success ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div>
                    <p>{testResult.message}</p>
                    {testResult.fileCount !== undefined && (
                      <p className="mt-1 text-xs opacity-80">
                        Files found in library: {testResult.fileCount}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {!config?.configured && (
                <p className="text-muted-foreground text-xs">
                  Configure all environment variables above before testing the
                  connection.
                </p>
              )}
            </div>
          </div>

          {/* Synchronization */}
          <div className="border-border/50 bg-card rounded-md border">
            <div className="border-border/30 flex items-center gap-2 border-b px-5 py-3.5">
              <FolderSync className="text-muted-foreground h-4 w-4" />
              <h2 className="text-sm font-semibold">
                Document synchronisation
              </h2>
            </div>

            <div className="space-y-3 p-5">
              <p className="text-muted-foreground text-xs">
                Download new and updated files from SharePoint, extract text,
                generate embeddings, and ingest into the QMS document base with{' '}
                <code className="bg-muted rounded px-1 py-0.5 text-[11px]">
                  source=&apos;sharepoint&apos;
                </code>
                .
              </p>

              <button
                onClick={handleSync}
                disabled={syncing || !config?.configured}
                className="bg-primary text-primary-foreground flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syncing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Synchronizing…
                  </>
                ) : (
                  <>
                    <FolderSync className="h-4 w-4" />
                    Sync now
                  </>
                )}
              </button>

              {/* Sync results */}
              {syncResult && (
                <div className="border-border/30 bg-muted/30 space-y-2 rounded-lg border p-4">
                  <h3 className="text-muted-foreground text-xs font-semibold">
                    Sync Results
                  </h3>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <ResultCard
                      label="Total Files"
                      value={syncResult.totalFiles}
                    />
                    <ResultCard
                      label="New"
                      value={syncResult.newFiles}
                      color="green"
                    />
                    <ResultCard
                      label="Updated"
                      value={syncResult.updatedFiles}
                      color="blue"
                    />
                    <ResultCard
                      label="Unchanged"
                      value={syncResult.skippedFiles}
                      color="gray"
                    />
                    <ResultCard
                      label="Criticality changed"
                      value={syncResult.criticalityChanges}
                      color="blue"
                    />
                    <ResultCard
                      label="Removed"
                      value={syncResult.removedFiles}
                      color="gray"
                    />
                    <ResultCard
                      label="Duplicates removed"
                      value={syncResult.duplicatesRemoved}
                      color="gray"
                    />
                  </div>

                  {syncResult.errors.length > 0 && (
                    <div className="mt-2 space-y-1">
                      <p className="text-danger text-xs font-medium">
                        Errors ({syncResult.errors.length}):
                      </p>
                      {syncResult.errors.map((err, i) => (
                        <div
                          key={i}
                          className="border-danger/30 bg-danger-subtle text-danger rounded border px-3 py-1.5 text-xs"
                        >
                          <span className="font-medium">{err.fileName}:</span>{' '}
                          {err.error}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Criticality mapping reference */}
          <div className="border-border/50 bg-card rounded-md border">
            <div className="border-border/30 flex items-center gap-2 border-b px-5 py-3.5">
              <Shield className="text-muted-foreground h-4 w-4" />
              <h2 className="text-sm font-semibold">
                How permissions map to criticality
              </h2>
            </div>

            <div className="space-y-3 p-5">
              <p className="text-muted-foreground text-xs">
                Criticality follows who can read the file in SharePoint, and is
                re-checked on every sync. The organisation-wide groups can be
                set with the{' '}
                <code className="bg-muted rounded px-1 py-0.5 text-[11px]">
                  SHAREPOINT_ORG_WIDE_GROUPS
                </code>{' '}
                environment variable (a JSON list of group names).
              </p>
              {config?.criticalityDescription && (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {config.criticalityDescription.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </PageBody>
    </>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function ResultCard({
  label,
  value,
  color,
}: {
  label: string;
  value: number;
  color?: 'green' | 'blue' | 'gray';
}) {
  const colorClass =
    color === 'green'
      ? 'text-success '
      : color === 'blue'
        ? 'text-info '
        : color === 'gray'
          ? 'text-muted-foreground'
          : 'text-foreground';

  return (
    <div className="bg-background rounded-lg p-2.5 text-center">
      <p className={`text-lg font-bold ${colorClass}`}>{value}</p>
      <p className="text-muted-foreground text-[10px]">{label}</p>
    </div>
  );
}
