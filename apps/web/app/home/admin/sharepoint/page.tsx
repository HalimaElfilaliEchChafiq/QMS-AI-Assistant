'use client';

import { useCallback, useEffect, useState } from 'react';

import { Check } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

import { LevelPill, StatusPill } from '~/components/quality/pills';

/**
 * -------------------------------------------------------
 * Admin SharePoint Page
 *
 * Allows administrators to:
 *   - View SharePoint configuration status
 *   - Test the connection to SharePoint
 *   - Launch manual synchronisation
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

/** Sort key of a "High: ..." mapping line: High first, unknown lines last. */
function levelRank(line: string): number {
  const order = ['High', 'Medium', 'Low'];
  const index = order.findIndex((level) => line.startsWith(`${level}:`));
  return index === -1 ? order.length : index;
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
        setError(data.error || 'Synchronisation failed');
      }
    } catch {
      setError('Network error during synchronisation');
    } finally {
      setSyncing(false);
    }
  }, [loadConfig]);

  const env = config ? Object.entries(config.envStatus) : [];
  const missing = env.filter(([, set]) => !set).map(([name]) => name);
  const ready = Boolean(config?.configured);

  return (
    <>
      <PageHeader
        title="SharePoint"
        description="Optional: keep a SharePoint document library in sync with the QMS index."
      />
      <PageBody>
        {loading ? (
          <div
            className="grid max-w-5xl gap-3"
            role="status"
            aria-busy="true"
            aria-label="Loading SharePoint settings"
          >
            <Skeleton className="h-6 w-80" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : (
          <div className="grid items-start gap-4 pb-8 xl:grid-cols-[minmax(0,1fr)_24rem]">
            <section
              className="bg-surface rounded-md border"
              aria-labelledby="sp-connection"
            >
              <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
                <div>
                  <h2 id="sp-connection" className="text-sm font-semibold">
                    Connection
                  </h2>
                  <p className="text-muted-foreground text-xs">
                    {ready
                      ? `Configured. ${config?.syncedDocuments ?? 0} document${config?.syncedDocuments === 1 ? '' : 's'} synchronised so far.`
                      : `${missing.length === env.length ? `None of the ${env.length} settings is set` : `${env.length - missing.length} of ${env.length} settings set`}. Everything else in QualityPilot works without SharePoint.`}
                  </p>
                </div>
                <StatusPill tone={ready ? 'success' : 'neutral'}>
                  {ready ? 'Configured' : 'Not configured'}
                </StatusPill>
              </header>

              {error ? (
                <p
                  role="alert"
                  className="text-danger border-b px-4 py-2 text-sm"
                >
                  {error}
                </p>
              ) : null}

              <div className="grid gap-3 border-b px-4 py-3 text-sm">
                {ready ? (
                  <p>
                    Every setting is present in the server environment. Settings
                    never live in the database.
                  </p>
                ) : (
                  <div className="grid gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,65ch)_minmax(16rem,1fr)]">
                    <ol className="grid list-decimal content-start gap-2 pl-5">
                      <li>
                        In Microsoft Entra ID, register an application with an
                        application permission that can read the library&rsquo;s
                        files and their sharing (for example{' '}
                        <code className="font-mono text-xs">
                          Sites.Read.All
                        </code>
                        ), and grant admin consent.
                      </li>
                      <li>
                        Add the tenant, the application&rsquo;s client ID and
                        secret, the site and the drive to the server
                        environment, under the names listed here (README,
                        &ldquo;SharePoint connector&rdquo;).
                      </li>
                      <li>
                        Restart the web app, then test the connection here.
                      </li>
                    </ol>
                    <div>
                      <h3 className="text-muted-foreground mb-2 text-xs font-medium">
                        Server settings
                      </h3>
                      {/* In the order of .env.example, one per line. */}
                      <ul className="grid grid-cols-[max-content_max-content] gap-x-4 gap-y-1.5">
                        {env.map(([name, set]) => (
                          <li
                            key={name}
                            className="col-span-2 grid grid-cols-subgrid items-center text-xs"
                          >
                            <code className="font-mono">{name}</code>
                            {set ? (
                              <span className="text-success flex items-center gap-1">
                                <Check className="h-3.5 w-3.5" aria-hidden />
                                Set
                              </span>
                            ) : (
                              <span className="text-muted-foreground">
                                Not set
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid gap-3 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleTestConnection}
                    disabled={!ready || testing || syncing}
                  >
                    {testing ? 'Testing...' : 'Test connection'}
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSync}
                    disabled={!ready || syncing || testing}
                  >
                    {syncing ? 'Synchronising...' : 'Synchronise now'}
                  </Button>
                  {!ready ? (
                    <span className="text-muted-foreground text-xs">
                      Available once every setting is present.
                    </span>
                  ) : null}
                </div>
                {testResult ? (
                  <p
                    role="status"
                    className={
                      testResult.success
                        ? 'text-success text-sm'
                        : 'text-danger text-sm'
                    }
                  >
                    {testResult.message}
                    {testResult.fileCount !== undefined
                      ? ` ${testResult.fileCount} files visible.`
                      : ''}
                  </p>
                ) : null}
                {syncResult ? (
                  <div className="grid gap-2">
                    <dl className="grid grid-cols-3 gap-x-6 gap-y-1 text-sm sm:grid-cols-7">
                      {(
                        [
                          ['Files', syncResult.totalFiles],
                          ['New', syncResult.newFiles],
                          ['Updated', syncResult.updatedFiles],
                          ['Unchanged', syncResult.skippedFiles],
                          [
                            'Criticality changed',
                            syncResult.criticalityChanges,
                          ],
                          ['Removed', syncResult.removedFiles],
                          ['Duplicates', syncResult.duplicatesRemoved],
                        ] as const
                      ).map(([label, value]) => (
                        <div key={label}>
                          <dt className="text-muted-foreground text-xs">
                            {label}
                          </dt>
                          <dd className="font-medium tabular-nums">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {syncResult.errors.length > 0 ? (
                      <ul className="text-danger grid gap-0.5 text-xs">
                        {syncResult.errors.map((e) => (
                          <li key={e.fileName}>
                            <span className="font-mono">{e.fileName}</span>:{' '}
                            {e.error}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </section>

            <aside
              className="bg-surface self-start rounded-md border"
              aria-labelledby="sp-mapping"
            >
              <header className="border-b px-4 py-3">
                <h2 id="sp-mapping" className="text-sm font-semibold">
                  How permissions map to criticality
                </h2>
                <p className="text-muted-foreground text-xs">
                  Re-checked on every sync, from who can read the file in
                  SharePoint.
                </p>
              </header>
              <ul className="grid gap-2 px-4 py-3 text-sm">
                {/* High first, the order Users and Documents use. */}
                {[...(config?.criticalityDescription ?? [])]
                  .sort((a, b) => levelRank(a) - levelRank(b))
                  .map((line) => {
                    // "Low: shared with ..." from describeAudiencePolicy: the level leads each line.
                    const match = /^(Low|Medium|High):\s*(.*)$/.exec(line);
                    if (!match) return <li key={line}>{line}</li>;
                    return (
                      <li
                        key={line}
                        className="grid grid-cols-[5.5rem_1fr] gap-2"
                      >
                        <span>
                          <LevelPill
                            level={
                              match[1]!.toLowerCase() as
                                | 'low'
                                | 'medium'
                                | 'high'
                            }
                          />
                        </span>
                        <span>{sentenceCase(match[2]!)}</span>
                      </li>
                    );
                  })}
              </ul>
              <p className="text-muted-foreground border-t px-4 py-3 text-xs">
                Which groups count as the whole organisation is a server setting
                (README, &ldquo;SharePoint connector&rdquo;).
              </p>
            </aside>
          </div>
        )}
      </PageBody>
    </>
  );
}

/** "shared with the whole organisation" -> "Shared with the whole organisation". */
function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
