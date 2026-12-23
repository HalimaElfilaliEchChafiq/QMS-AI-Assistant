/**
 * Admin changes that alter how every answer is produced (model settings, an
 * embedding re-index) are recorded in the audit trail with who made them.
 */
import { NextRequest } from 'next/server';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loggerModule } from './supabase-mock';

const state = vi.hoisted(() => ({
  audits: [] as Array<{ userId: string; action: string; summary: string }>,
  job: null as null | {
    jobId: number;
    targetModelId: string;
    done: number;
    total: number;
  },
  admin: true,
}));

vi.mock('@kit/shared/logger', () => loggerModule);
vi.mock('~/lib/audit-trail', () => ({
  recordAudit: async (entry: {
    userId: string;
    action: string;
    summary: string;
  }) => {
    state.audits.push(entry);
  },
}));
vi.mock('~/lib/server/verify-admin-api', async () => {
  class AdminAuthError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  }
  return {
    AdminAuthError,
    verifyAdminForApi: async () => {
      if (!state.admin) throw new AdminAuthError('Admin access required', 403);
      return { id: 'admin-1' };
    },
  };
});
vi.mock('@kit/llm/client', () => ({ configuredCloudKeys: () => ({}) }));
vi.mock('@kit/ingestion/pipeline', () => ({
  runReindexJob: async () => state.job,
  safeIngestionMessage: (e: unknown) => String(e),
}));
vi.mock('@kit/supabase/server-client', () => ({
  getSupabaseServerClient: () => ({
    rpc: async () => ({ error: null }),
  }),
}));
vi.mock('@kit/supabase/server-admin-client', () => ({
  getSupabaseServerAdminClient: () => {
    const chain = {
      update: () => chain,
      eq: () => chain,
      select: () => chain,
      single: async () => ({ data: { deployment_mode: 'local' }, error: null }),
    };
    return { from: () => chain };
  },
}));

const CONFIG = {
  deployment_mode: 'local',
  local_model: 'qualitypilot/gemma4-e4b-text',
  local_url: 'http://localhost:11434',
  cloud_model: 'gpt-4o-mini',
  cloud_provider: 'openai',
};

beforeEach(() => {
  state.audits.length = 0;
  state.job = null;
  state.admin = true;
});

describe('POST /api/admin/llm-config', () => {
  it('records the new settings with the admin who saved them', async () => {
    const route = await import('../../app/api/admin/llm-config/route');
    const res = await route.POST(
      new Request('http://localhost/api/admin/llm-config', {
        method: 'POST',
        body: JSON.stringify(CONFIG),
      }),
    );
    expect(res.status).toBe(200);
    expect(state.audits).toEqual([
      {
        userId: 'admin-1',
        action: 'llm_config_update',
        summary: 'Model settings: local, qualitypilot/gemma4-e4b-text',
      },
    ]);
  });

  it('records nothing when the settings are refused', async () => {
    const route = await import('../../app/api/admin/llm-config/route');
    const res = await route.POST(
      new Request('http://localhost/api/admin/llm-config', {
        method: 'POST',
        body: JSON.stringify({
          ...CONFIG,
          local_url: 'http://169.254.169.254',
        }),
      }),
    );
    expect(res.status).toBe(400);
    expect(state.audits).toEqual([]);
  });
});

describe('POST /api/admin/embeddings/reindex', () => {
  const post = async () => {
    const route = await import('../../app/api/admin/embeddings/reindex/route');
    return route.POST(
      new NextRequest('http://localhost/api/admin/embeddings/reindex', {
        method: 'POST',
        body: JSON.stringify({ targetModelId: 'bge-m3' }),
      }),
    );
  };

  it('records a finished re-index with its scope and model', async () => {
    state.job = { jobId: 7, targetModelId: 'bge-m3', done: 199, total: 199 };
    expect((await post()).status).toBe(200);
    expect(state.audits).toEqual([
      {
        userId: 'admin-1',
        action: 'embedding_reindex',
        summary: 'Re-indexed 199 of 199 passages with bge-m3',
      },
    ]);
  });

  it('records nothing when there was no job to run', async () => {
    expect((await post()).status).toBe(200);
    expect(state.audits).toEqual([]);
  });

  it('refuses a non-admin before anything is recorded', async () => {
    state.admin = false;
    expect((await post()).status).toBe(403);
    expect(state.audits).toEqual([]);
  });
});
