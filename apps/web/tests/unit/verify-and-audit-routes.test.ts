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

const verify = await import('../../app/api/qms/verify/route');
const audit = await import('../../app/api/qms/audit/program/route');

beforeEach(() => resetState());

describe('/api/qms/verify', () => {
  it('lists the catalogue for a signed-in user and refuses anonymous ones', async () => {
    expect((await verify.GET()).status).toBe(401);
    state.user = { id: 'u' };
    const res = await verify.GET();
    const body = (await res.json()) as {
      requirements: Array<{ clause: string }>;
      maxClauses: number;
    };
    expect(body.requirements.length).toBeGreaterThan(0);
    expect(body.maxClauses).toBe(12);
  });

  it('refuses an oversized body from its declared length before reading it', async () => {
    state.user = { id: 'u' };
    const request = new NextRequest('http://localhost/api/qms/verify', {
      method: 'POST',
      body: 'x',
      headers: {
        'content-length': String(11 * 1024 * 1024),
        'content-type': 'multipart/form-data; boundary=b',
      },
    });
    const res = await verify.POST(request);
    expect(res.status).toBe(413);
  });

  it('refuses a body without a declared length and malformed multipart', async () => {
    state.user = { id: 'u' };
    const chunked = new NextRequest('http://localhost/api/qms/verify', {
      method: 'POST',
      body: 'x',
      headers: { 'content-type': 'multipart/form-data; boundary=b' },
    });
    chunked.headers.delete('content-length');
    expect((await verify.POST(chunked)).status).toBe(411);
    const malformed = new NextRequest('http://localhost/api/qms/verify', {
      method: 'POST',
      body: 'not a form',
      headers: {
        'content-length': '10',
        'content-type': 'multipart/form-data; boundary=b',
      },
    });
    expect((await verify.POST(malformed)).status).toBe(400);
  });

  it('asks for a file when none is attached', async () => {
    state.user = { id: 'u' };
    const form = new FormData();
    form.set('clauses', '7.2');
    const request = new NextRequest('http://localhost/api/qms/verify', {
      method: 'POST',
      body: form,
    });
    const length = (await request.clone().arrayBuffer()).byteLength;
    const res = await verify.POST(
      new NextRequest(request, {
        headers: {
          'content-length': String(length),
          'content-type': request.headers.get('content-type')!,
        },
      }),
    );
    expect(res.status).toBe(400);
  });

  it('answers a damaged file with a 422 JSON error, not a server error', async () => {
    state.user = { id: 'u' };
    const catalogue = (await (await verify.GET()).json()) as {
      requirements: Array<{ clause: string }>;
    };
    const form = new FormData();
    form.set('clauses', catalogue.requirements[0]!.clause);
    form.set(
      'file',
      new File(['%PDF-1.7 this is not really a PDF'], 'procedure.pdf', {
        type: 'application/pdf',
      }),
    );
    const request = new NextRequest('http://localhost/api/qms/verify', {
      method: 'POST',
      body: form,
    });
    const length = (await request.clone().arrayBuffer()).byteLength;
    const res = await verify.POST(
      new NextRequest(request, {
        headers: {
          'content-length': String(length),
          'content-type': request.headers.get('content-type')!,
        },
      }),
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/could not be read/);
  });
});

describe('POST /api/qms/audit/program', () => {
  const post = (body: string) =>
    audit.POST(
      new NextRequest('http://localhost/api/qms/audit/program', {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json' },
      }),
    );

  it('refuses anonymous requests and malformed bodies', async () => {
    expect((await post('{}')).status).toBe(401);
    state.user = { id: 'u' };
    expect((await post('not json')).status).toBe(400);
    const invalid = await post(JSON.stringify({ processes: [] }));
    expect(invalid.status).toBe(400);
    expect(
      ((await invalid.json()) as { issues: unknown[] }).issues.length,
    ).toBeGreaterThan(0);
  });

  it('returns a programme that passed its own validation', async () => {
    state.user = { id: 'u' };
    const res = await post(
      JSON.stringify({
        standard: 'ISO9001',
        startMonth: '2027-01',
        months: 12,
        processes: [
          {
            id: 'P-MFG',
            name: 'Production',
            department: 'Production',
            ownerId: 'prod-manager',
            risk: 'high',
            clauses: ['7.1.5', '8.5.1', '8.7'],
          },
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
            id: 'aud-q',
            name: 'Auditor Q',
            department: 'Quality',
            standards: ['ISO9001'],
            maxAuditsPerMonth: 2,
          },
          {
            id: 'aud-hr',
            name: 'Auditor HR',
            department: 'Human Resources',
            standards: ['ISO9001'],
            maxAuditsPerMonth: 2,
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const { program } = (await res.json()) as {
      program: {
        audits: Array<{ processId: string; auditorId: string | null }>;
      };
    };
    expect(program.audits.filter((a) => a.processId === 'P-MFG')).toHaveLength(
      3,
    );
    // The quality auditor never audits the quality process.
    expect(
      program.audits
        .filter((a) => a.processId === 'P-QA')
        .every((a) => a.auditorId === 'aud-hr'),
    ).toBe(true);
  });
});
