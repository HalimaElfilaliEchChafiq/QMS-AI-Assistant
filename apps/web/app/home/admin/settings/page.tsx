'use client';

import { useCallback, useEffect, useId, useState } from 'react';

import {
  ALLOWED_LOCAL_LLM_HOSTS,
  ALLOWED_LOCAL_LLM_PORTS,
} from '@kit/llm/url-allowlist';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { PageBody, PageHeader } from '@kit/ui/page';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@kit/ui/select';
import { Skeleton } from '@kit/ui/skeleton';
import { cn } from '@kit/ui/utils';

import { formatDateTime } from '~/components/quality/format';
import { StatusPill, humanise } from '~/components/quality/pills';
import { type LlmConfigInput, llmConfigSchema } from '~/lib/llm-config.schema';

const DEFAULT_CONFIG: LlmConfigInput = {
  deployment_mode: 'local',
  local_url: 'http://127.0.0.1:11434',
  local_model: 'qualitypilot/gemma4-e4b-text',
  cloud_provider: 'openai',
  cloud_model: 'gpt-4.1-mini',
};

type CloudKeys = Record<LlmConfigInput['cloud_provider'], boolean>;
const NO_KEYS: CloudKeys = {
  openai: false,
  openai_compatible: false,
  anthropic: false,
};

/** The server variables each vendor needs; keys are never entered in the browser. */
const KEY_HELP: Record<LlmConfigInput['cloud_provider'], string> = {
  openai: 'Set OPENAI_API_KEY in the server environment.',
  openai_compatible:
    'Set LLM_BASE_URL and LLM_API_KEY in the server environment.',
  anthropic: 'Set ANTHROPIC_API_KEY in the server environment.',
};

const MODES: {
  value: LlmConfigInput['deployment_mode'];
  label: string;
  description: string;
}[] = [
  {
    value: 'local',
    label: 'Local',
    description:
      'Ollama on this machine. Documents and questions never leave it.',
  },
  {
    value: 'cloud',
    label: 'Cloud',
    description:
      'A hosted provider. Passages sent as context leave the machine.',
  },
];

interface InstalledModel {
  name: string;
  sizeBytes: number | null;
  parameters: string | null;
  quantization: string | null;
}

interface EmbeddingRegistry {
  models: {
    id: string;
    provider: string;
    model: string;
    dimension: number;
    is_active: boolean;
  }[];
  jobs: {
    id: number;
    target_model_id: string;
    status: string;
    total_chunks: number | null;
    done_chunks: number | null;
    error: string | null;
    updated_at: string;
  }[];
  chunks: { total: number; onActiveModel: number };
}

type Connection =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok'; model: string; latencyMs: number; checkedAt: Date }
  | { kind: 'error'; message: string };

const GIB = 1024 ** 3;

function pickSettings(
  row: Partial<Record<keyof LlmConfigInput, unknown>>,
): Partial<LlmConfigInput> {
  const keys = Object.keys(llmConfigSchema.shape) as (keyof LlmConfigInput)[];
  return Object.fromEntries(
    keys.filter((k) => row[k] != null).map((k) => [k, row[k]]),
  ) as Partial<LlmConfigInput>;
}

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? `Request failed with HTTP ${res.status}`;
}

/**
 * Name, quantisation and download size. Ollama's parameter count is left
 * out: for Gemma 4 E4B it reports the raw 7.5B next to a name that says
 * "effective 4B", which reads as a contradiction.
 */
function ModelLabel({ model: m }: { model: InstalledModel }) {
  const facts = [
    m.quantization,
    m.sizeBytes ? `${(m.sizeBytes / GIB).toFixed(1)} GB` : null,
  ].filter(Boolean);
  return (
    <span className="inline-flex items-baseline gap-2">
      <code className="font-mono text-xs">{m.name}</code>
      {facts.length ? (
        <span className="text-muted-foreground text-xs">
          {facts.join(', ')}
        </span>
      ) : null}
    </span>
  );
}

function EmbeddingPanel() {
  const [registry, setRegistry] = useState<EmbeddingRegistry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [running, setRunning] = useState(false);
  const [runStatus, setRunStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const targetId = useId();

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/embeddings/reindex');
      if (!res.ok) throw new Error(await readError(res));
      setRegistry((await res.json()) as EmbeddingRegistry);
      setError(null);
    } catch (e: unknown) {
      setError(
        e instanceof Error
          ? e.message
          : 'The embedding registry could not be read.',
      );
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function reindex(targetModelId?: string) {
    setRunning(true);
    setRunStatus(null);
    try {
      const res = await fetch('/api/admin/embeddings/reindex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetModelId ? { targetModelId } : {}),
      });
      setRunStatus(
        res.ok
          ? { kind: 'success', message: 'Re-index finished.' }
          : { kind: 'error', message: await readError(res) },
      );
    } catch {
      setRunStatus({
        kind: 'error',
        message: 'The server could not be reached.',
      });
    } finally {
      setRunning(false);
      setTarget('');
      void refresh();
    }
  }

  const active = registry?.models.find((m) => m.is_active);
  const others = registry?.models.filter((m) => !m.is_active) ?? [];
  // Jobs store the registry id ("ollama/bge-m3"); show the model name used above.
  const modelName = (id: string) =>
    registry?.models.find((m) => m.id === id)?.model ?? id;
  const openJob = registry?.jobs.find(
    (j) => j.status !== 'done' && j.status !== 'failed',
  );
  const consistent = registry
    ? registry.chunks.total === registry.chunks.onActiveModel
    : false;

  return (
    <aside
      className="bg-surface self-start rounded-md border"
      aria-labelledby="embedding-title"
    >
      <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div>
          <h2 id="embedding-title" className="text-sm font-semibold">
            Embedding model
          </h2>
          <p className="text-muted-foreground text-xs">
            Questions are always embedded with the model that built the index.
          </p>
        </div>
        {registry ? (
          <StatusPill tone={consistent ? 'success' : 'warning'}>
            {consistent ? 'Index consistent' : 'Re-index needed'}
          </StatusPill>
        ) : null}
      </header>
      {error ? (
        <div role="alert" className="grid gap-2 px-4 py-3">
          <p className="text-danger text-sm">{error}</p>
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => void refresh()}
          >
            Retry
          </Button>
        </div>
      ) : !registry ? (
        <div className="grid gap-2 px-4 py-3" aria-busy="true">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-5 w-64" />
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 px-4 py-3 text-sm">
            <dt className="text-muted-foreground">Active model</dt>
            <dd>
              {active ? (
                <code className="font-mono text-xs">{active.model}</code>
              ) : (
                'None'
              )}
            </dd>
            <dt className="text-muted-foreground">Dimension</dt>
            <dd className="tabular-nums">{active?.dimension ?? 'Not set'}</dd>
            <dt className="text-muted-foreground">Passages</dt>
            <dd className="tabular-nums">
              {registry.chunks.onActiveModel} of {registry.chunks.total} on the
              active model
            </dd>
            <dt className="text-muted-foreground">Last full re-index</dt>
            <dd>
              {openJob ? (
                `${humanise(openJob.status)}: ${openJob.done_chunks ?? 0} of ${openJob.total_chunks ?? 'unknown'} passages`
              ) : registry.jobs[0] ? (
                // One sentence instead of a comma chain: what was done, with what, when.
                <>
                  {registry.jobs[0].status === 'done'
                    ? 'Re-indexed'
                    : humanise(registry.jobs[0].status)}
                  {registry.jobs[0].total_chunks != null
                    ? ` ${registry.jobs[0].total_chunks} passages`
                    : ''}{' '}
                  with{' '}
                  <code className="font-mono text-xs">
                    {modelName(registry.jobs[0].target_model_id)}
                  </code>
                  , {formatDateTime(registry.jobs[0].updated_at)}
                </>
              ) : (
                'None run yet'
              )}
            </dd>
          </dl>
          <footer className="grid gap-2 border-t px-4 py-3">
            {others.length > 0 ? (
              <label className="grid gap-1 text-sm" htmlFor={targetId}>
                <span className="font-medium">Switch model</span>
                <span className="flex gap-2">
                  <Select value={target || undefined} onValueChange={setTarget}>
                    <SelectTrigger id={targetId} className="h-8 min-w-0 flex-1">
                      <SelectValue placeholder="Choose a registered model" />
                    </SelectTrigger>
                    <SelectContent>
                      {others.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.model} ({m.dimension}-d)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!target || running}
                    onClick={() => {
                      const count = registry?.chunks.total ?? 0;
                      if (
                        window.confirm(
                          `Re-embed all ${count} passages with ${modelName(target)}? Search keeps using the current model until the re-index finishes, which can take several minutes for a large corpus.`,
                        )
                      )
                        void reindex(target);
                    }}
                  >
                    Switch and re-index
                  </Button>
                </span>
                {!target ? (
                  <span className="text-muted-foreground text-xs">
                    Pick a model to re-embed all {registry?.chunks.total ?? 0}{' '}
                    passages with it.
                  </span>
                ) : null}
              </label>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              {!consistent || openJob ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={running}
                  onClick={() => void reindex()}
                >
                  {running ? 'Re-indexing...' : 'Resume re-index'}
                </Button>
              ) : null}
              {running ? (
                <span className="text-muted-foreground text-xs">
                  Large corpora take several minutes.
                </span>
              ) : null}
              {runStatus ? (
                <span
                  role="status"
                  className={
                    runStatus.kind === 'success'
                      ? 'text-success text-sm'
                      : 'text-danger text-sm'
                  }
                >
                  {runStatus.message}
                </span>
              ) : null}
            </div>
          </footer>
        </>
      )}
    </aside>
  );
}

export default function AdminSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [connection, setConnection] = useState<Connection>({ kind: 'idle' });
  const [cloudKeys, setCloudKeys] = useState<CloudKeys>(NO_KEYS);
  const [config, setConfig] = useState<LlmConfigInput>(DEFAULT_CONFIG);
  // The settings as last loaded or saved: Save is offered only when the form differs.
  const [savedConfig, setSavedConfig] =
    useState<LlmConfigInput>(DEFAULT_CONFIG);
  const [installed, setInstalled] = useState<InstalledModel[] | null>(null);
  const [installedError, setInstalledError] = useState<string | null>(null);
  const ids = {
    url: useId(),
    model: useId(),
    provider: useId(),
    cloudModel: useId(),
  };

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/llm-config')
      .then(async (res) => {
        if (!res.ok) throw new Error(await readError(res));
        return res.json() as Promise<
          LlmConfigInput & { cloud_keys: CloudKeys }
        >;
      })
      .then(({ cloud_keys, ...rest }) => {
        if (cancelled) return;
        // The row also carries id and updated_at; the strict schema accepts only the settings.
        const parsed = llmConfigSchema.safeParse({
          ...DEFAULT_CONFIG,
          ...pickSettings(rest),
        });
        const loaded = parsed.success ? parsed.data : DEFAULT_CONFIG;
        setConfig(loaded);
        setSavedConfig(loaded);
        setCloudKeys(cloud_keys ?? NO_KEYS);
      })
      .catch(
        (e: unknown) =>
          !cancelled &&
          setLoadError(
            e instanceof Error ? e.message : 'Could not load settings',
          ),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const loadInstalled = useCallback(async (url: string) => {
    setInstalledError(null);
    try {
      const res = await fetch(
        `/api/admin/llm-config/models?url=${encodeURIComponent(url)}`,
      );
      if (!res.ok) {
        setInstalled(null);
        return setInstalledError(await readError(res));
      }
      setInstalled(((await res.json()) as { models: InstalledModel[] }).models);
    } catch {
      setInstalled(null);
      setInstalledError('The server could not be reached.');
    }
  }, []);

  const testConnection = useCallback(async (current: LlmConfigInput) => {
    setConnection({ kind: 'checking' });
    try {
      const res = await fetch('/api/admin/llm-config/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(current),
      });
      if (!res.ok)
        return setConnection({ kind: 'error', message: await readError(res) });
      const data = (await res.json()) as { model?: string; latencyMs?: number };
      setConnection({
        kind: 'ok',
        model: data.model ?? current.local_model,
        latencyMs: data.latencyMs ?? 0,
        checkedAt: new Date(),
      });
    } catch {
      setConnection({
        kind: 'error',
        message: 'The server could not be reached.',
      });
    }
  }, []);

  // Once the saved settings are loaded, read the installed models and check the connection.
  useEffect(() => {
    if (loading || loadError) return;
    if (config.deployment_mode === 'local')
      void loadInstalled(config.local_url);
    void testConnection(config);
    // Only on load: later checks are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, loadError]);

  async function save() {
    setSaving(true);
    setSaveStatus(null);
    try {
      const res = await fetch('/api/admin/llm-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (res.ok) setSavedConfig(config);
      setSaveStatus(
        res.ok
          ? {
              kind: 'success',
              message: 'Saved. New questions use these settings.',
            }
          : { kind: 'error', message: await readError(res) },
      );
    } catch {
      setSaveStatus({
        kind: 'error',
        message: 'The server could not be reached.',
      });
    } finally {
      setSaving(false);
    }
  }

  const dirty = JSON.stringify(config) !== JSON.stringify(savedConfig);

  const modelInList =
    installed?.some((m) => m.name === config.local_model) ?? false;

  return (
    <>
      <PageHeader
        title="Model settings"
        description="Which language model answers questions and drafts deliverables. API keys stay in the server environment, never in the database."
      />
      <PageBody>
        {loading ? (
          <div
            className="grid max-w-5xl gap-3"
            role="status"
            aria-busy="true"
            aria-label="Loading settings"
          >
            <Skeleton className="h-16 w-full max-w-2xl" />
            <Skeleton className="h-40 w-full max-w-2xl" />
          </div>
        ) : loadError ? (
          <div role="alert" className="grid max-w-2xl gap-3">
            <p className="text-danger text-sm">
              Settings could not be loaded: {loadError}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="justify-self-start"
              onClick={() => window.location.reload()}
            >
              Retry
            </Button>
          </div>
        ) : (
          <div className="grid items-start gap-4 pb-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <section
              className="bg-surface rounded-md border"
              aria-labelledby="llm-title"
            >
              <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
                <div>
                  <h2 id="llm-title" className="text-sm font-semibold">
                    Language model
                  </h2>
                  <p
                    className="text-muted-foreground text-xs"
                    aria-live="polite"
                  >
                    {connection.kind === 'checking'
                      ? 'Checking the connection...'
                      : connection.kind === 'ok'
                        ? `Connected: a test reply of up to 10 tokens took ${connection.latencyMs} ms, ${formatDateTime(connection.checkedAt)}.${
                            connection.model !==
                            (config.deployment_mode === 'local'
                              ? config.local_model
                              : config.cloud_model)
                              ? ` Still answering with ${connection.model} until you save.`
                              : ''
                          }`
                        : connection.kind === 'error'
                          ? connection.message
                          : 'Not checked yet.'}
                  </p>
                </div>
                <StatusPill
                  tone={
                    connection.kind === 'ok'
                      ? 'success'
                      : connection.kind === 'error'
                        ? 'danger'
                        : 'neutral'
                  }
                >
                  {connection.kind === 'ok'
                    ? 'Connected'
                    : connection.kind === 'error'
                      ? 'Unreachable'
                      : 'Checking'}
                </StatusPill>
              </header>

              <div className="grid gap-4 px-4 py-4">
                <fieldset className="grid gap-2 sm:grid-cols-2">
                  <legend className="mb-2 text-sm font-medium">
                    Where the model runs
                  </legend>
                  {MODES.map((mode) => {
                    // Cloud cannot run without a provider key on the server; it stays
                    // selectable only if it is already the saved mode, so it can be left.
                    const unavailable =
                      mode.value === 'cloud' &&
                      !Object.values(cloudKeys).some(Boolean) &&
                      config.deployment_mode !== 'cloud';
                    return (
                      <label
                        key={mode.value}
                        className={cn(
                          'has-[:checked]:border-primary has-[:focus-visible]:ring-ring flex items-start gap-2 rounded-md border px-3 py-2 has-[:focus-visible]:ring-1',
                          unavailable ? 'cursor-not-allowed' : 'cursor-pointer',
                        )}
                      >
                        <input
                          type="radio"
                          name="deployment_mode"
                          value={mode.value}
                          disabled={unavailable}
                          checked={config.deployment_mode === mode.value}
                          onChange={() =>
                            setConfig({
                              ...config,
                              deployment_mode: mode.value,
                            })
                          }
                          className="accent-primary mt-1"
                        />
                        <span className="grid gap-0.5">
                          <span
                            className={cn(
                              'text-sm font-medium',
                              unavailable && 'text-muted-foreground',
                            )}
                          >
                            {mode.label}
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {mode.description}
                            {mode.value === 'cloud' &&
                            !Object.values(cloudKeys).some(Boolean)
                              ? ' No provider key is set on the server.'
                              : ''}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </fieldset>

                {config.deployment_mode === 'local' ? (
                  <div className="grid gap-3">
                    <label className="grid gap-1 text-sm" htmlFor={ids.url}>
                      <span className="font-medium">Ollama URL</span>
                      <span className="flex gap-2">
                        <Input
                          id={ids.url}
                          value={config.local_url}
                          onChange={(e) =>
                            setConfig({ ...config, local_url: e.target.value })
                          }
                          className="h-8"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void loadInstalled(config.local_url)}
                        >
                          List models
                        </Button>
                      </span>
                      <span className="text-muted-foreground text-xs">
                        Allowed hosts: {ALLOWED_LOCAL_LLM_HOSTS.join(', ')}, on
                        port {ALLOWED_LOCAL_LLM_PORTS.join(', ')}.
                      </span>
                    </label>
                    <label className="grid gap-1 text-sm" htmlFor={ids.model}>
                      <span className="font-medium">Model</span>
                      {installed && installed.length > 0 ? (
                        <Select
                          value={config.local_model}
                          onValueChange={(local_model) =>
                            setConfig({ ...config, local_model })
                          }
                        >
                          <SelectTrigger id={ids.model} className="h-8">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {!modelInList ? (
                              <SelectItem value={config.local_model}>
                                <code className="font-mono text-xs">
                                  {config.local_model}
                                </code>{' '}
                                (not installed)
                              </SelectItem>
                            ) : null}
                            {installed.map((m) => (
                              <SelectItem key={m.name} value={m.name}>
                                <ModelLabel model={m} />
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id={ids.model}
                          value={config.local_model}
                          onChange={(e) =>
                            setConfig({
                              ...config,
                              local_model: e.target.value,
                            })
                          }
                          className="h-8"
                        />
                      )}
                      <span
                        className={cn(
                          'text-xs',
                          installedError
                            ? 'text-danger'
                            : 'text-muted-foreground',
                        )}
                      >
                        {installedError ? (
                          `Installed models could not be listed: ${installedError}`
                        ) : (
                          <>
                            Chosen by measurement:{' '}
                            <code className="font-mono">
                              reports/model_selection.md
                            </code>{' '}
                            compares the candidates on the gold set.
                          </>
                        )}
                      </span>
                    </label>
                  </div>
                ) : (
                  <div className="grid gap-3">
                    <label
                      className="grid gap-1 text-sm"
                      htmlFor={ids.provider}
                    >
                      <span className="font-medium">Provider</span>
                      <Select
                        value={config.cloud_provider}
                        onValueChange={(value) =>
                          setConfig({
                            ...config,
                            cloud_provider:
                              value as LlmConfigInput['cloud_provider'],
                          })
                        }
                      >
                        <SelectTrigger id={ids.provider} className="h-8">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="openai">OpenAI</SelectItem>
                          <SelectItem value="openai_compatible">
                            OpenAI-compatible endpoint
                          </SelectItem>
                          <SelectItem value="anthropic">Anthropic</SelectItem>
                        </SelectContent>
                      </Select>
                    </label>
                    <label
                      className="grid gap-1 text-sm"
                      htmlFor={ids.cloudModel}
                    >
                      <span className="font-medium">Model</span>
                      <Input
                        id={ids.cloudModel}
                        value={config.cloud_model}
                        onChange={(e) =>
                          setConfig({ ...config, cloud_model: e.target.value })
                        }
                        className="h-8"
                      />
                    </label>
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      API key
                      <StatusPill
                        tone={
                          cloudKeys[config.cloud_provider]
                            ? 'success'
                            : 'neutral'
                        }
                      >
                        {cloudKeys[config.cloud_provider]
                          ? 'Set on the server'
                          : 'Not set'}
                      </StatusPill>
                      {!cloudKeys[config.cloud_provider] ? (
                        <span className="text-muted-foreground text-xs">
                          {KEY_HELP[config.cloud_provider]}
                        </span>
                      ) : null}
                    </p>
                  </div>
                )}
              </div>

              <footer className="flex flex-wrap items-center gap-3 border-t px-4 py-3">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void testConnection(config)}
                  disabled={connection.kind === 'checking'}
                >
                  {connection.kind === 'checking'
                    ? 'Testing...'
                    : 'Test connection'}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void save()}
                  disabled={saving || !dirty}
                  title={dirty ? undefined : 'No changes to save'}
                >
                  {saving ? 'Saving...' : 'Save'}
                </Button>
                {!dirty && !saving && !saveStatus ? (
                  <span className="text-muted-foreground text-xs">
                    No unsaved changes
                  </span>
                ) : null}
                {saveStatus ? (
                  <span
                    role="status"
                    className={
                      saveStatus.kind === 'success'
                        ? 'text-success text-sm'
                        : 'text-danger text-sm'
                    }
                  >
                    {saveStatus.message}
                  </span>
                ) : null}
              </footer>
            </section>

            <EmbeddingPanel />
          </div>
        )}
      </PageBody>
    </>
  );
}
