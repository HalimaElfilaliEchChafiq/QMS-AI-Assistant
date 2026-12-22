import { NextRequest } from 'next/server';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type PfmeaRow } from '@kit/quality/pfmea';
import { type PfmeaExportMeta } from '@kit/quality/pfmea-export';

import {
  adminClientModule,
  resetState,
  serverClientModule,
  state,
} from './supabase-mock';

vi.mock('@kit/supabase/server-client', () => serverClientModule);
vi.mock('@kit/supabase/server-admin-client', () => adminClientModule);

const workbookCalls: Array<{
  meta: PfmeaExportMeta;
  rows: readonly PfmeaRow[];
}> = [];
vi.mock('@kit/quality/pfmea-export', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@kit/quality/pfmea-export')>();
  return {
    ...actual,
    pfmeaWorkbook: async (meta: PfmeaExportMeta, rows: readonly PfmeaRow[]) => {
      workbookCalls.push({ meta, rows });
      return actual.pfmeaWorkbook(meta, rows);
    },
  };
});

const { POST } = await import('../../app/api/qms/export/route');

const OWNER = 'user-1';
const row = (over: Record<string, unknown> = {}) => ({
  processStep: 'OP20 Press-fit',
  processFunction: 'Press bearing to depth 12.0 +/- 0.1 mm',
  failureMode: 'Bearing short of depth',
  failureEffect: 'Noise at customer',
  failureCause: 'Worn stop block',
  preventionControl: 'Weekly stop-block check',
  detectionControl: 'Force-displacement monitoring',
  severity: 9,
  occurrence: 4,
  detection: 1,
  ...over,
});
const report = (rows: unknown[]) => ({
  id: 'rep-1',
  user_id: OWNER,
  process: 'Press-fit',
  product: 'WP-220',
  created_at: '2027-01-15T10:00:00Z',
  rows,
});

const post = (body: unknown) =>
  POST(
    new NextRequest('http://localhost/api/qms/export', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );

beforeEach(() => {
  resetState();
  workbookCalls.length = 0;
});

describe('POST /api/qms/export (xlsx)', () => {
  it('refuses anonymous requests', async () => {
    const res = await post({ type: 'pfmea', id: 'rep-1', format: 'xlsx' });
    expect(res.status).toBe(401);
  });

  it("refuses another user's report", async () => {
    state.user = { id: 'someone-else' };
    state.rows = { accounts: { role: 'user' }, pfmea_reports: report([row()]) };
    const res = await post({ type: 'pfmea', id: 'rep-1', format: 'xlsx' });
    expect(res.status).toBe(403);
  });

  it('recomputes Action Priority instead of trusting the stored value', async () => {
    state.user = { id: OWNER };
    state.rows = {
      accounts: { role: 'user' },
      pfmea_reports: report([row({ actionPriority: 'L' })]),
    };
    const res = await post({
      type: 'pfmea',
      id: 'rep-1',
      format: 'xlsx',
      header: { customer: 'Northline Pumps', team: '  ' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('spreadsheetml');
    // S9 O4 D1 is M in the AIAG-VDA 2019 reconstruction (see action-priority tests).
    expect(workbookCalls[0]!.rows.map((r) => r.actionPriority)).toEqual(['M']);
    expect(workbookCalls[0]!.meta.customer).toBe('Northline Pumps');
    expect(workbookCalls[0]!.meta.team).toBeUndefined();
    expect(state.filters).toEqual([
      { table: 'accounts', column: 'id', value: OWNER },
      { table: 'pfmea_reports', column: 'id', value: 'rep-1' },
    ]);
  });

  it("lets an administrator export another user's report", async () => {
    state.user = { id: 'admin-1' };
    state.rows = {
      accounts: { role: 'admin' },
      pfmea_reports: report([row()]),
    };
    const res = await post({ type: 'pfmea', id: 'rep-1', format: 'xlsx' });
    expect(res.status).toBe(200);
  });

  it('explains that a report without structured rows must be regenerated', async () => {
    state.user = { id: OWNER };
    state.rows = { accounts: { role: 'user' }, pfmea_reports: report([]) };
    const res = await post({ type: 'pfmea', id: 'rep-1', format: 'xlsx' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /regenerate/,
    );
  });

  it('answers 400, not 500, to malformed bodies and ids', async () => {
    state.user = { id: OWNER };
    const raw = await POST(
      new NextRequest('http://localhost/api/qms/export', {
        method: 'POST',
        body: '{not json',
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(raw.status).toBe(400);
    expect((await post({ type: 'pfmea', id: 42, format: 'xlsx' })).status).toBe(
      400,
    );
    expect((await post(null)).status).toBe(400);
  });

  it('refuses a report with invalid rows (409) and writes no file', async () => {
    state.user = { id: OWNER };
    state.rows = {
      accounts: { role: 'user' },
      pfmea_reports: report([row(), row({ severity: 11 })]),
    };
    const res = await post({ type: 'pfmea', id: 'rep-1', format: 'xlsx' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain(
      '1 of 2 rows',
    );
    expect(workbookCalls).toHaveLength(0);
  });

  it('refuses Excel for anything but PFMEA reports', async () => {
    state.user = { id: OWNER };
    const res = await post({ type: 'checklist', id: 'c-1', format: 'xlsx' });
    expect(res.status).toBe(400);
  });
});
