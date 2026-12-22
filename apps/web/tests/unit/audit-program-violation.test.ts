import { NextRequest } from 'next/server';

import { describe, expect, it, vi } from 'vitest';

import { loggerModule, serverClientModule, state } from './supabase-mock';

vi.mock('@kit/supabase/server-client', () => serverClientModule);
vi.mock('@kit/shared/logger', () => loggerModule);
vi.mock('@kit/quality/audit-program', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@kit/quality/audit-program')>();
  // Simulates a planner bug: the validator finds a violation in the planned programme.
  return {
    ...actual,
    validateProgram: vi.fn(() => ['A01: aud-q is not independent of P-QA']),
  };
});

const audit = await import('../../app/api/qms/audit/program/route');

describe('POST /api/qms/audit/program when the planner breaks its own rules', () => {
  it('returns 500 with the violations instead of the programme', async () => {
    state.user = { id: 'u' };
    const body = {
      standard: 'ISO9001',
      startMonth: '2027-01',
      processes: [
        {
          id: 'P-QA',
          name: 'Quality',
          department: 'Quality',
          ownerId: 'qa-manager',
          risk: 'low',
          clauses: ['9.2'],
        },
      ],
      auditors: [
        {
          id: 'aud-hr',
          name: 'Auditor HR',
          department: 'Human Resources',
          standards: ['ISO9001'],
          maxAuditsPerMonth: 2,
        },
      ],
    };
    const res = await audit.POST(
      new NextRequest('http://localhost/api/qms/audit/program', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(res.status).toBe(500);
    const json = (await res.json()) as {
      violations: string[];
      program?: unknown;
    };
    expect(json.violations).toEqual(['A01: aud-q is not independent of P-QA']);
    expect(json.program).toBeUndefined();
  });
});
