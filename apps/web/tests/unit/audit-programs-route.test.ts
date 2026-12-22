import { NextRequest } from 'next/server';

import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const route = await import('../../app/api/qms/audit/programs/route');

const REQUEST = {
  standard: 'ISO9001',
  startMonth: '2027-01',
  months: 12,
  processes: [
    {
      id: 'p-mfg',
      name: 'Production',
      department: 'Production',
      ownerId: 'o-prod',
      risk: 'high',
      clauses: ['7.1.5', '8.5.1'],
    },
    {
      id: 'p-qa',
      name: 'Quality',
      department: 'Quality',
      ownerId: 'a-q',
      risk: 'low',
      clauses: ['9.2'],
    },
  ],
  auditors: [
    {
      id: 'a-q',
      name: 'Auditor Q',
      department: 'Quality',
      standards: ['ISO9001'],
    },
    {
      id: 'a-hr',
      name: 'Auditor HR',
      department: 'Human resources',
      standards: ['ISO9001'],
    },
  ],
};

const post = (body: unknown) =>
  route.POST(
    new NextRequest('http://localhost/api/qms/audit/programs', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );

beforeEach(() => resetState());

describe('POST /api/qms/audit/programs', () => {
  it('refuses anonymous users, malformed bodies and short titles', async () => {
    expect((await post({ title: 'Programme', request: REQUEST })).status).toBe(
      401,
    );
    state.user = { id: 'u' };
    expect((await post('not json')).status).toBe(400);
    const res = await post({ title: 'x', request: REQUEST });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/title/);
    expect(state.inserts).toEqual([]);
  });

  it('saves the planned programme with the request it was planned from', async () => {
    state.user = { id: 'u' };
    const res = await post({ title: 'ISO 9001 audits 2027', request: REQUEST });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      audits: number;
      issues: number;
    };
    expect(body.id).toBe('audit_programs-1');
    expect(body.audits).toBeGreaterThan(0);
    const [insert] = state.inserts;
    expect(insert?.table).toBe('audit_programs');
    const values = insert!.values as {
      title: string;
      standard: string;
      request: { months: number };
      program: { audits: Array<{ processId: string; auditorId: string }> };
    };
    expect(values).toMatchObject({
      title: 'ISO 9001 audits 2027',
      standard: 'ISO9001',
    });
    // The owner of the quality process audits elsewhere, never their own process.
    expect(
      values.program.audits
        .filter((a) => a.processId === 'p-qa')
        .every((a) => a.auditorId === 'a-hr'),
    ).toBe(true);
  });
});
