'use client';

import { useEffect, useId, useState } from 'react';

import { Badge } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@kit/ui/tabs';

import type { LlmConfigInput } from '~/lib/llm-config.schema';

type Status = { kind: 'success' | 'error'; message: string } | null;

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

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? `Request failed with HTTP ${res.status}`;
}

export default function AdminSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const [cloudKeys, setCloudKeys] = useState<CloudKeys>(NO_KEYS);
  const [config, setConfig] = useState<LlmConfigInput>(DEFAULT_CONFIG);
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
        setConfig({ ...DEFAULT_CONFIG, ...rest });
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

  const send = async (kind: 'save' | 'test') => {
    setBusy(kind);
    setStatus(null);
    try {
      const res = await fetch(
        kind === 'save'
          ? '/api/admin/llm-config'
          : '/api/admin/llm-config/test',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config),
        },
      );
      if (!res.ok) {
        setStatus({ kind: 'error', message: await readError(res) });
        return;
      }
      const data = (await res.json()) as { model?: string; latencyMs?: number };
      setStatus({
        kind: 'success',
        message:
          kind === 'save'
            ? 'Configuration saved.'
            : `Connected to ${data.model ?? 'the model'} in ${data.latencyMs ?? 0} ms.`,
      });
    } catch (e) {
      setStatus({
        kind: 'error',
        message: e instanceof Error ? e.message : 'Network error',
      });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <PageBody>
        <div
          className="flex max-w-2xl flex-col gap-4"
          aria-busy="true"
          aria-label="Loading settings"
        >
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </PageBody>
    );
  }

  if (loadError) {
    return (
      <PageBody>
        <div role="alert" className="max-w-2xl space-y-3">
          <h1 className="text-lg font-semibold">
            Settings could not be loaded
          </h1>
          <p className="text-muted-foreground text-sm">{loadError}</p>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </div>
      </PageBody>
    );
  }

  return (
    <>
      <PageHeader
        title="Model settings"
        description="Choose the local model served by Ollama or a cloud provider. API keys are read from the server environment and are never stored in the database."
      />
      <PageBody>
        <div className="flex max-w-2xl flex-col gap-6">
          <Tabs
            value={config.deployment_mode}
            onValueChange={(val) =>
              setConfig({
                ...config,
                deployment_mode: val as LlmConfigInput['deployment_mode'],
              })
            }
          >
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="local">Local (Ollama)</TabsTrigger>
              <TabsTrigger value="cloud">Cloud</TabsTrigger>
            </TabsList>

            <TabsContent value="local" className="mt-4 space-y-4">
              <div className="space-y-2">
                <Label htmlFor={ids.url}>Ollama URL</Label>
                <Input
                  id={ids.url}
                  value={config.local_url}
                  onChange={(e) =>
                    setConfig({ ...config, local_url: e.target.value })
                  }
                />
                <p className="text-muted-foreground text-xs">
                  Allowed hosts: localhost, 127.0.0.1, ollama,
                  host.docker.internal, on port 11434.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={ids.model}>Model</Label>
                <Input
                  id={ids.model}
                  value={config.local_model}
                  onChange={(e) =>
                    setConfig({ ...config, local_model: e.target.value })
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="cloud" className="mt-4 space-y-4">
              <div className="space-y-2">
                <Label htmlFor={ids.provider}>Provider</Label>
                <select
                  id={ids.provider}
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  value={config.cloud_provider}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      cloud_provider: e.target
                        .value as LlmConfigInput['cloud_provider'],
                    })
                  }
                >
                  <option value="openai">OpenAI</option>
                  <option value="openai_compatible">
                    OpenAI-compatible endpoint
                  </option>
                  <option value="anthropic">Anthropic</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={ids.cloudModel}>Model</Label>
                <Input
                  id={ids.cloudModel}
                  value={config.cloud_model}
                  onChange={(e) =>
                    setConfig({ ...config, cloud_model: e.target.value })
                  }
                />
              </div>
              <p className="text-sm">
                API key:{' '}
                <Badge
                  variant={
                    cloudKeys[config.cloud_provider] ? 'success' : 'outline'
                  }
                >
                  {cloudKeys[config.cloud_provider]
                    ? 'configured on the server'
                    : 'not configured'}
                </Badge>
                {!cloudKeys[config.cloud_provider] && (
                  <span className="text-muted-foreground ml-2 text-xs">
                    {KEY_HELP[config.cloud_provider]}
                  </span>
                )}
              </p>
            </TabsContent>
          </Tabs>

          <div aria-live="polite" className="min-h-6 text-sm">
            {status && (
              <span
                className={
                  status.kind === 'success'
                    ? 'text-success'
                    : 'text-destructive'
                }
              >
                {status.message}
              </span>
            )}
          </div>

          <div className="border-border flex gap-3 border-t pt-4">
            <Button
              variant="outline"
              onClick={() => send('test')}
              disabled={busy !== null}
            >
              {busy === 'test' ? 'Testing...' : 'Test connection'}
            </Button>
            <Button onClick={() => send('save')} disabled={busy !== null}>
              {busy === 'save' ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </div>
      </PageBody>
    </>
  );
}
