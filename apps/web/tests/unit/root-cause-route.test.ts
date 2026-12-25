/**
 * POST /api/qms/8d/root-cause: only the report's author or an admin may draft,
 * checked before any retrieval; the report is raised to the criticality of the
 * passages used, and the response carries its new updated_at so the editor's
 * next save is not refused as stale (review finding, phase 6).
 */
import { NextRequest } from 'next/server';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  UPDATED_AT,
  adminClientModule,
  loggerModule,
  resetState,
  serverClientModule,
  state,
} from './supabase-mock';

const calls = vi.hoisted(() => ({
  search: 0,
  references: [] as Array<{ content: string; document: object }>,
}));

vi.mock('@kit/supabase/server-client', () => serverClientModule);
vi.mock('@kit/supabase/server-admin-client', () => adminClientModule);
vi.mock('@kit/shared/logger', () => loggerModule);
const audits: Array<{ action: string; summary: string }> = [];
vi.mock('~/lib/audit-trail', () => ({
  recordAudit: async (entry: { action: string; summary: string }) => {
    audits.push(entry);
  },
}));
vi.mock('@kit/ingestion/hybrid-search', () => ({
  createHybridSearch: () => ({
    search: async () => {
      calls.search++;
      return calls.references;
    },
  }),
}));
vi.mock('@kit/llm/client', () => ({
  createLLMProvider: async () => ({ model: 'test-model' }),
}));
vi.mock('@kit/quality/eight-d', () => ({
  draftRootCause: async () => ({
    analysis: { occurrence: {}, escape: {} },
    repairRequested: false,
    issues: [],
  }),
}));

const { POST } = await import('../../app/api/qms/8d/root-cause/route');

const REPORT = '5a1d0c4e-2b7f-4c1a-9d3e-6f8a7b9c0d1e';
const AUTHOR = 'user-author';

const post = (body: object) =>
  POST(
    new NextRequest('http://localhost/api/qms/8d/root-cause', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );
const body = {
  reportId: REPORT,
  expectedUpdatedAt: '2026-12-01T00:00:00Z',
  title: 'Housing leak at the customer',
  part: 'HSG-100 pump housing',
  problem: 'Leak at end-of-line test',
};
const passage = (criticality: string) => ({
  documentId: `doc-${criticality}`,
  content: 'Leak test procedure',
  document: { title: `PR ${criticality}`, criticality },
});

beforeEach(() => {
  resetState();
  calls.search = 0;
  calls.references = [];
  audits.length = 0;
  state.user = { id: AUTHOR };
  state.rows.eight_d_reports = {
    created_by: AUTHOR,
    reference: '8D-2026-017',
    criticality: 'low',
    updated_at: '2026-12-01T00:00:00Z',
  };
  state.rows.accounts = { role: 'user' };
});

describe('POST /api/qms/8d/root-cause', () => {
  it('requires the report being drafted', async () => {
    const { reportId: _omitted, ...withoutReport } = body;
    expect((await post(withoutReport)).status).toBe(400);
    expect(calls.search).toBe(0);
  });

  it('refuses a user who is neither the author nor an admin before retrieving anything', async () => {
    state.user = { id: 'someone-else' };
    const res = await post(body);
    expect(res.status).toBe(403);
    expect(calls.search).toBe(0);
  });

  it('returns 404 for a report the caller cannot see', async () => {
    state.rows.eight_d_reports = null;
    expect((await post(body)).status).toBe(404);
    expect(calls.search).toBe(0);
  });

  it('raises the report to the highest passage criticality and returns its new updated_at', async () => {
    calls.references = [passage('medium'), passage('high')];
    const res = await post(body);
    expect(res.status).toBe(200);
    // The trail names the report, as the other 8D entries do.
    expect(audits).toEqual([
      {
        userId: AUTHOR,
        action: '8d_root_cause',
        summary: `Drafted D4 for 8D-2026-017: ${body.part}`,
      },
    ]);
    const json = (await res.json()) as {
      criticality: string;
      updatedAt: string;
    };
    expect(json.criticality).toBe('high');
    expect(json.updatedAt).toBe(UPDATED_AT);
    const raise = state.writes.find(
      (w) => w.table === 'eight_d_reports' && w.op === 'update',
    );
    expect(raise).toMatchObject({
      client: 'admin',
      values: { criticality: 'high' },
    });
  });

  it('leaves the report and its updated_at alone when the passages are not more restricted', async () => {
    calls.references = [passage('low')];
    const json = (await (await post(body)).json()) as {
      criticality: string;
      updatedAt: string;
    };
    expect(json.criticality).toBe('low');
    expect(json.updatedAt).toBe('2026-12-01T00:00:00Z');
    expect(state.writes.filter((w) => w.op === 'update')).toEqual([]);
  });

  it('gives a stale editor nothing to adopt, so its next save is refused', async () => {
    calls.references = [passage('low')];
    const stale = (await (
      await post({ ...body, expectedUpdatedAt: '2026-11-30T00:00:00Z' })
    ).json()) as { updatedAt: string | null };
    expect(stale.updatedAt).toBeNull();
  });

  it('still raises the level when a save landed between the read and the raise', async () => {
    calls.references = [passage('high')];
    state.updatedRows = 0;
    const json = (await (await post(body)).json()) as {
      criticality: string;
      updatedAt: string | null;
    };
    expect(json.criticality).toBe('high');
    expect(json.updatedAt).toBeNull();
    const raises = state.writes.filter(
      (w) => w.table === 'eight_d_reports' && w.op === 'update',
    );
    expect(raises).toHaveLength(2);
    expect(state.filters).toContainEqual({
      table: 'eight_d_reports',
      column: 'updated_at',
      value: '2026-12-01T00:00:00Z',
    });
  });
});
