/**
 * The quality-workspace write routes: users have no direct INSERT/UPDATE on these
 * tables (migrations 20261222000600 and 0800), so each route must authorise the
 * caller itself before it writes with the service role.
 */
import { NextRequest } from 'next/server';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_AP_TABLE,
  computeActionPriority,
} from '@kit/quality/action-priority';
import { PFMEA_MAX_TEXT } from '@kit/quality/pfmea';

import { complete } from '../../../../packages/quality/src/__tests__/eight-d-fixtures';
import {
  adminClientModule,
  loggerModule,
  resetState,
  serverClientModule,
  state,
} from './supabase-mock';

vi.mock('@kit/supabase/server-client', () => serverClientModule);
vi.mock('@kit/supabase/server-admin-client', () => adminClientModule);
vi.mock('@kit/shared/logger', () => loggerModule);

const pfmeaRoute = await import('../../app/api/qms/pfmea/[id]/route');
const eightDRoute = await import('../../app/api/qms/8d/reports/[id]/route');
const eightDCreateRoute = await import('../../app/api/qms/8d/reports/route');

const ID = '5a1d0c4e-2b7f-4c1a-9d3e-6f8a7b9c0d1e';
const OWNER = 'user-owner';

function request(method: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/x/${ID}`, {
    method,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}
const params = { params: Promise.resolve({ id: ID }) };

const adminWrites = () =>
  state.writes.filter((w) => w.client === 'admin' && w.table !== 'audit_trail');
const auditEntries = () =>
  state.writes.filter((w) => w.table === 'audit_trail');

beforeEach(() => resetState());

describe('PUT /api/qms/pfmea/:id', () => {
  const row = {
    processStep: 'OP 20 Bore',
    processFunction: 'Bore to 42.00 +/- 0.02 mm',
    failureMode: 'Bore oversize',
    failureEffect: 'Leak at customer end-of-line test',
    failureCause: 'Tool wear',
    preventionControl: 'Tool life counter',
    detectionControl: 'Air gauge every part',
    severity: 9,
    occurrence: 3,
    detection: 7,
  };
  const put = (body: unknown) => pfmeaRoute.PUT(request('PUT', body), params);

  it('refuses anonymous callers and unknown ids before reading anything', async () => {
    expect((await put({ rows: [row] })).status).toBe(401);
    state.user = { id: OWNER };
    const bad = await pfmeaRoute.PUT(request('PUT', { rows: [row] }), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(bad.status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it('returns 404 and writes nothing for a report the caller cannot see', async () => {
    state.user = { id: 'someone-else' };
    state.rows.pfmea_reports = null;
    const res = await put({ rows: [row] });
    expect(res.status).toBe(404);
    expect(adminWrites()).toEqual([]);
  });

  it('stores the computed Action Priority, never the one in the request', async () => {
    state.user = { id: OWNER };
    state.rows.pfmea_reports = { id: ID };
    const res = await put({ rows: [{ ...row, actionPriority: 'L' }] });
    expect(res.status).toBe(200);
    const expected = computeActionPriority(9, 3, 7, DEFAULT_AP_TABLE);
    expect(expected).not.toBe('L');
    const [write] = adminWrites();
    expect(write?.op).toBe('update');
    expect(
      (write?.values as { rows: Array<{ actionPriority: string }> }).rows[0]
        ?.actionPriority,
    ).toBe(expected);
    expect((write?.values as { invalid_rows: unknown[] }).invalid_rows).toEqual(
      [],
    );
    expect(auditEntries()).toHaveLength(1);
  });

  it('keeps the id of a saved row and gives a new row its own', async () => {
    state.user = { id: OWNER };
    state.rows.pfmea_reports = { id: ID };
    const kept = '3f2b8c1e-5d4a-4e7b-9c1d-2a6f8e0b7c54';
    const res = await put({ rows: [{ ...row, id: kept }, row] });
    expect(res.status).toBe(200);
    const [write] = adminWrites();
    const ids = (write?.values as { rows: Array<{ id: string }> }).rows.map(
      (r) => r.id,
    );
    expect(ids[0]).toBe(kept);
    expect(ids[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).not.toBe(kept);
    const body = (await res.json()) as { rows: Array<{ id: string }> };
    expect(body.rows.map((r) => r.id)).toEqual(ids);
  });

  it('refuses a completion date after today and writes nothing', async () => {
    state.user = { id: OWNER };
    state.rows.pfmea_reports = { id: ID };
    const res = await put({
      rows: [
        { ...row, actionStatus: 'completed', completionDate: '2999-01-01' },
      ],
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /after today/,
    );
    expect(adminWrites()).toHaveLength(0);
  });

  it('rejects invalid rows with the issues and writes nothing', async () => {
    state.user = { id: OWNER };
    state.rows.pfmea_reports = { id: ID };
    const res = await put({
      rows: [
        { ...row, severity: 11 },
        { ...row, failureMode: 'x'.repeat(PFMEA_MAX_TEXT + 1) },
      ],
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { issues: Array<{ index: number }> };
    expect(new Set(body.issues.map((i) => i.index))).toEqual(new Set([0, 1]));
    expect(state.writes).toEqual([]);
  });
});

describe('PUT /api/qms/8d/reports/:id', () => {
  const stored = {
    created_by: OWNER,
    reference: '8D-2026-019',
    customer: 'Northwind Motors',
    part: 'HSG-100',
    received_on: '2026-12-18',
    report: { complaint: { reference: 'CC-2026-019' } },
    updated_at: '2026-12-20T10:00:00+00:00',
  };
  const report = {
    complaint: {
      reference: 'FORGED-1',
      customer: 'Forged customer',
      part: 'Forged part',
      receivedOn: '2020-01-01',
    },
    d1Team: { leader: 'Maya Okafor', members: [] },
    d2Problem: { what: 'Bore above tolerance' },
    d7Prevention: {},
    d8Closure: {},
  };
  const put = (body: unknown) => eightDRoute.PUT(request('PUT', body), params);

  it('returns 404 for a report that does not exist', async () => {
    state.user = { id: OWNER };
    state.rows.eight_d_reports = null;
    expect((await put({ title: 'Bore diameter', report })).status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it('refuses a signed-in user who is neither the creator nor an admin', async () => {
    state.user = { id: 'another-user' };
    state.rows.eight_d_reports = stored;
    state.rows.accounts = { role: 'user' };
    expect((await put({ title: 'Bore diameter', report })).status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it('lets an admin save a report someone else opened', async () => {
    state.user = { id: 'an-admin' };
    state.rows.eight_d_reports = stored;
    state.rows.accounts = { role: 'admin' };
    expect((await put({ title: 'Bore diameter', report })).status).toBe(200);
    expect(adminWrites()).toHaveLength(1);
  });

  it('keeps the stored complaint header whatever the body sends', async () => {
    state.user = { id: OWNER };
    state.rows.eight_d_reports = stored;
    expect((await put({ title: 'Bore diameter', report })).status).toBe(200);
    const values = adminWrites()[0]?.values as {
      report: { complaint: unknown };
      customer?: unknown;
    };
    expect(values.report.complaint).toEqual({
      reference: 'CC-2026-019',
      customer: 'Northwind Motors',
      part: 'HSG-100',
      receivedOn: '2026-12-18',
    });
    expect(values.customer).toBeUndefined();
    expect((auditEntries()[0]?.values as { query: string }).query).toBe(
      'Saved 8D-2026-019',
    );
  });

  it('falls back to the 8D number when the stored report has no complaint number', async () => {
    state.user = { id: OWNER };
    state.rows.eight_d_reports = { ...stored, report: null };
    expect((await put({ title: 'Bore diameter', report })).status).toBe(200);
    expect(
      (
        adminWrites()[0]?.values as {
          report: { complaint: { reference: string } };
        }
      ).report.complaint.reference,
    ).toBe('8D-2026-019');
  });
});

describe('PUT /api/qms/8d/reports/:id, versions, dates and closure', () => {
  const stored = {
    created_by: OWNER,
    reference: '8D-2027-014',
    customer: 'Northline Pumps',
    part: 'WP-220 housing',
    received_on: '2027-02-03',
    report: { complaint: { reference: 'CC-2027-014' } },
    updated_at: '2027-04-02T08:00:00+00:00',
  };
  const put = (body: unknown) => eightDRoute.PUT(request('PUT', body), params);
  const written = () =>
    adminWrites()[0]?.values as { closed_on: string | null } | undefined;

  beforeEach(() => {
    // The complete fixture's dates run to 1 Apr 2027; "today" is after them.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-06-01T12:00:00Z'));
    state.user = { id: OWNER };
    state.rows.eight_d_reports = stored;
  });
  afterEach(() => vi.useRealTimers());

  it('closes a report only when every discipline is complete', async () => {
    expect(
      (await put({ title: 'Bearing short', report: complete })).status,
    ).toBe(200);
    expect(written()?.closed_on).toBe('2027-04-01');
  });

  it('clears the closure of a report reopened with an incomplete discipline', async () => {
    const reopened = {
      ...complete,
      d7Prevention: { ...complete.d7Prevention, lessonsLearned: '' },
    };
    expect(
      (await put({ title: 'Bearing short', report: reopened })).status,
    ).toBe(200);
    expect(written()?.closed_on).toBeNull();
  });

  it('refuses dates after today and writes nothing', async () => {
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));
    const res = await put({ title: 'Bearing short', report: complete });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { issues: Array<{ path: string }> };
    expect(body.issues.map((i) => i.path)).toContain('d8Closure.closedOn');
    expect(adminWrites()).toEqual([]);
  });

  it('returns 409 when the editor started from an older version', async () => {
    const res = await put({
      title: 'Bearing short',
      report: complete,
      updatedAt: '2027-04-01T08:00:00+00:00',
    });
    expect(res.status).toBe(409);
    expect(adminWrites()).toEqual([]);
  });

  it('accepts the same version written in another timestamp format', async () => {
    const res = await put({
      title: 'Bearing short',
      report: complete,
      updatedAt: '2027-04-02T08:00:00.000Z',
    });
    expect(res.status).toBe(200);
  });

  it('makes the write conditional on the version it read, and reports a lost race as 409', async () => {
    state.updatedRows = 0;
    const res = await put({ title: 'Bearing short', report: complete });
    expect(res.status).toBe(409);
    expect(state.filters).toContainEqual({
      table: 'eight_d_reports',
      column: 'updated_at',
      value: stored.updated_at,
    });
    expect(auditEntries()).toEqual([]);
  });
});

describe('POST /api/qms/8d/reports', () => {
  it('creates the report with the service role in the caller’s name', async () => {
    state.user = { id: OWNER };
    const res = await eightDCreateRoute.POST(
      request('POST', {
        reference: '8D-2026-020',
        title: 'Burr on bracket edge',
        customer: 'Calder Trucks',
        part: 'BR-100',
        receivedOn: '2026-12-20',
      }),
    );
    expect(res.status).toBe(201);
    const [write] = adminWrites();
    expect(write).toMatchObject({
      client: 'admin',
      op: 'insert',
      table: 'eight_d_reports',
    });
    expect((write?.values as { created_by: string }).created_by).toBe(OWNER);
    expect(
      (write?.values as { report: { complaint: { reference: string } } }).report
        .complaint.reference,
    ).toBe('8D-2026-020');
  });

  it('stores the customer complaint number apart from the 8D number', async () => {
    state.user = { id: OWNER };
    const res = await eightDCreateRoute.POST(
      request('POST', {
        reference: '8D-2026-020',
        complaintRef: 'CC-2026-020',
        title: 'Burr on bracket edge',
        customer: 'Calder Trucks',
        part: 'BR-100',
        receivedOn: '2026-12-20',
      }),
    );
    expect(res.status).toBe(201);
    const values = adminWrites()[0]?.values as {
      reference: string;
      report: { complaint: { reference: string } };
    };
    expect(values.reference).toBe('8D-2026-020');
    expect(values.report.complaint.reference).toBe('CC-2026-020');
  });

  it('refuses anonymous callers', async () => {
    const res = await eightDCreateRoute.POST(request('POST', {}));
    expect(res.status).toBe(401);
    expect(state.writes).toEqual([]);
  });
});
