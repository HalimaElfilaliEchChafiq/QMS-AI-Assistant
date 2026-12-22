import { describe, expect, it } from 'vitest';

import {
  type AuditProcess,
  type AuditProgramRequest,
  type Auditor,
  isIndependent,
  isQualified,
  monthRange,
  planAuditProgram,
  validateProgram,
} from '../audit-program';
import {
  CATALOGUE,
  CatalogueSchema,
  compareClauses,
  findRequirement,
  requirementsFor,
} from '../requirements';

const process = (
  id: string,
  department: string,
  risk: AuditProcess['risk'],
  clauses: string[],
  ownerId = `owner-${id}`,
): AuditProcess => ({
  id,
  name: `Process ${id}`,
  department,
  ownerId,
  risk,
  clauses,
});
const auditor = (
  id: string,
  department: string,
  standards: Auditor['standards'] = ['IATF16949'],
  maxAuditsPerMonth = 2,
) => ({ id, name: `Auditor ${id}`, department, standards, maxAuditsPerMonth });

const ISO_CLAUSES = requirementsFor('ISO9001').map((r) => r.clause);
const IATF_CLAUSES = requirementsFor('IATF16949').map((r) => r.clause);

/** An Atlas Components style programme: every ISO clause covered by some process. */
const atlas: AuditProgramRequest = {
  standard: 'ISO9001',
  startMonth: '2027-01',
  processes: [
    process(
      'P-MGT',
      'Management',
      'medium',
      ['4.1', '4.2', '4.4', '5.2', '5.3', '6.1', '6.2', '9.1.2', '9.3', '10.3'],
      'plant-manager',
    ),
    process(
      'P-MFG',
      'Production',
      'high',
      ['7.1.5', '7.2', '8.5.1', '8.5.2', '8.5.6', '8.6', '8.7'],
      'prod-manager',
    ),
    process('P-PUR', 'Purchasing', 'medium', ['8.4', '7.5'], 'buyer'),
    process(
      'P-ENG',
      'Engineering',
      'low',
      ['8.2', '8.3', '9.1.1'],
      'eng-manager',
    ),
    process('P-QA', 'Quality', 'high', ['9.2', '10.2', '7.5'], 'qa-manager'),
  ],
  auditors: [
    auditor('aud-quality', 'Quality'),
    auditor('aud-hr', 'Human Resources', ['ISO9001']),
    auditor('aud-logistics', 'Logistics', ['ISO9001'], 1),
  ],
};

describe('requirement catalogue', () => {
  it('is valid, unique and in a parseable clause format', () => {
    expect(CatalogueSchema.safeParse(CATALOGUE).success).toBe(true);
    expect(CATALOGUE.clauses.length).toBeGreaterThanOrEqual(30);
  });

  it('rejects a duplicated clause', () => {
    const twice = {
      version: 'x',
      clauses: [CATALOGUE.clauses[0], CATALOGUE.clauses[0]],
    };
    expect(CatalogueSchema.safeParse(twice).error?.issues[0]?.message).toMatch(
      /listed twice/,
    );
  });

  it('orders clauses numerically and treats IATF as a superset of ISO 9001', () => {
    expect(
      ['10.2', '7.1.5.1.1', '7.2', '7.1.5', '8.5.1.1', '8.5.1'].sort(
        compareClauses,
      ),
    ).toEqual(['7.1.5', '7.1.5.1.1', '7.2', '8.5.1', '8.5.1.1', '10.2']);
    expect(compareClauses('9.2', '9.2')).toBe(0);
    expect(IATF_CLAUSES).toEqual(expect.arrayContaining(ISO_CLAUSES));
    expect(ISO_CLAUSES).not.toContain('7.1.5.1.1');
    expect(IATF_CLAUSES).toContain('7.1.5.1.1');
    expect(findRequirement('7.1.5.1.1')?.title).toBe(
      'Measurement system analysis',
    );
    expect(
      findRequirement('7.1.5.1.1', { version: 'x', clauses: [] }),
    ).toBeUndefined();
  });
});

describe('helpers', () => {
  it('builds month ranges across year ends', () => {
    expect(monthRange('2026-11', 4)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(monthRange('2027-01', 12).at(-1)).toBe('2027-12');
  });

  it('checks qualification and independence', () => {
    expect(isQualified({ standards: ['IATF16949'] }, 'ISO9001')).toBe(true);
    expect(isQualified({ standards: ['ISO9001'] }, 'IATF16949')).toBe(false);
    expect(
      isIndependent(
        { id: 'a', department: ' quality ' },
        { ownerId: 'b', department: 'Quality' },
      ),
    ).toBe(false);
    expect(
      isIndependent(
        { id: 'b', department: 'HR' },
        { ownerId: 'b', department: 'Quality' },
      ),
    ).toBe(false);
    expect(
      isIndependent(
        { id: 'a', department: 'HR' },
        { ownerId: 'b', department: 'Quality' },
      ),
    ).toBe(true);
  });
});

describe('planAuditProgram', () => {
  const program = planAuditProgram(atlas);

  it('produces a programme that passes every validation rule, with no issues', () => {
    expect(validateProgram(atlas, program)).toEqual([]);
    expect(program.issues).toEqual([]);
    expect(program.coverage.uncovered).toEqual([]);
    expect(program.months).toHaveLength(12);
  });

  it('audits high-risk processes three times, once in each third of the cycle', () => {
    const mfg = program.audits
      .filter((a) => a.processId === 'P-MFG')
      .map((a) => a.month);
    expect(mfg).toHaveLength(3);
    expect(mfg[0]! < '2027-05').toBe(true);
    expect(mfg[1]! >= '2027-05' && mfg[1]! < '2027-09').toBe(true);
    expect(mfg[2]! >= '2027-09').toBe(true);
    expect(program.audits.filter((a) => a.processId === 'P-PUR')).toHaveLength(
      2,
    );
    expect(program.audits.filter((a) => a.processId === 'P-ENG')).toHaveLength(
      1,
    );
  });

  it('never lets auditors audit their own department', () => {
    const qa = program.audits.filter((a) => a.processId === 'P-QA');
    expect(qa.every((a) => a.auditorId !== 'aud-quality')).toBe(true);
  });

  it('builds the checklist from the catalogue questions of the audited clauses', () => {
    const pur = program.audits.find((a) => a.processId === 'P-PUR')!;
    expect(pur.clauses).toEqual(['7.5', '8.4']);
    expect(pur.checklist.map((c) => c.question)).toEqual([
      ...findRequirement('7.5')!.evidenceQuestions,
      ...findRequirement('8.4')!.evidenceQuestions,
    ]);
  });

  it('numbers audits in calendar order and is deterministic', () => {
    expect(program.audits.map((a) => a.id)).toEqual(
      program.audits.map((_, i) => `A${String(i + 1).padStart(2, '0')}`),
    );
    const months = program.audits.map((a) => a.month);
    expect([...months].sort()).toEqual(months);
    expect(planAuditProgram(atlas)).toEqual(program);
  });

  it('spreads audits so that no month holds more than its share', () => {
    const perMonth = program.months.map(
      (m) => program.audits.filter((a) => a.month === m).length,
    );
    expect(Math.max(...perMonth)).toBe(1);
  });

  it('reports unknown, out-of-scope and uncovered clauses', () => {
    const result = planAuditProgram({
      ...atlas,
      processes: [
        process('P1', 'Production', 'low', ['8.5.1', '99.9', '8.5.1.1']),
      ],
    });
    expect(result.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'unknown-clause',
        'out-of-scope-clause',
        'uncovered-clause',
      ]),
    );
    expect(result.audits[0]!.clauses).toEqual(['8.5.1']);
    expect(result.coverage.uncovered).toHaveLength(ISO_CLAUSES.length - 1);
  });

  it('plans no audit for a process without any in-scope clause', () => {
    const result = planAuditProgram({
      ...atlas,
      processes: [process('P1', 'Production', 'high', ['8.5.1.1'])],
    });
    expect(result.audits).toEqual([]);
    expect(
      validateProgram(
        {
          ...atlas,
          processes: [process('P1', 'Production', 'high', ['8.5.1.1'])],
        },
        result,
      ),
    ).toEqual([]);
  });

  it('flags a process that no qualified auditor can audit impartially', () => {
    const request: AuditProgramRequest = {
      ...atlas,
      processes: [process('P1', 'Quality', 'medium', ['9.2'])],
      auditors: [auditor('a1', 'Quality'), auditor('a2', 'HR', ['ISO9001'])],
      standard: 'IATF16949',
    };
    const result = planAuditProgram(request);
    expect(
      result.issues.find((i) => i.code === 'no-independent-auditor'),
    ).toMatchObject({ processId: 'P1', auditId: 'A01' });
    expect(result.audits[0]!.auditorId).toBeNull();
    expect(validateProgram(request, result)).toEqual([]);
  });

  it('flags audits that cannot be staffed when independent auditors are fully booked', () => {
    const request: AuditProgramRequest = {
      ...atlas,
      months: 1,
      processes: [
        process('P1', 'Production', 'low', ['8.5.1']),
        process('P2', 'Production', 'low', ['8.7']),
      ],
      auditors: [auditor('a1', 'Quality', ['ISO9001'], 1)],
    };
    const result = planAuditProgram(request);
    expect(result.audits.map((a) => a.auditorId)).toEqual(['a1', null]);
    expect(result.issues.filter((i) => i.code !== 'uncovered-clause')).toEqual([
      expect.objectContaining({
        code: 'no-available-auditor',
        processId: 'P2',
        auditId: 'A02',
      }),
    ]);
    expect(validateProgram(request, result)).toEqual([]);
  });

  it('links each unstaffed audit to its own issue', () => {
    const request: AuditProgramRequest = {
      ...atlas,
      processes: [process('P1', 'Quality', 'high', ['9.2'])],
      auditors: [auditor('a1', 'Quality')],
    };
    const result = planAuditProgram(request);
    const unstaffed = result.issues.filter(
      (i) => i.code === 'no-independent-auditor',
    );
    expect(unstaffed.map((i) => i.auditId)).toEqual(
      result.audits.map((a) => a.id),
    );
    expect(new Set(unstaffed.map((i) => i.auditId)).size).toBe(3);
    expect(validateProgram(request, result)).toEqual([]);
  });

  it('caps the number of audits at the cycle length', () => {
    const request: AuditProgramRequest = {
      ...atlas,
      months: 1,
      auditsPerCycle: { high: 3, medium: 1, low: 1 },
      processes: [process('P1', 'Production', 'high', ['8.5.1'])],
    };
    expect(planAuditProgram(request).audits).toHaveLength(1);
  });

  it('rejects malformed requests', () => {
    expect(() => planAuditProgram({ ...atlas, startMonth: '2027-13' })).toThrow(
      /YYYY-MM/,
    );
    expect(() =>
      planAuditProgram({
        ...atlas,
        auditors: [auditor('a', 'X'), auditor('a', 'Y')],
      }),
    ).toThrow(/auditor id a is used twice/);
    expect(() => planAuditProgram({ ...atlas, processes: [] })).toThrow();
    expect(() => planAuditProgram({ ...atlas, months: 37 })).toThrow();
    expect(() =>
      planAuditProgram({
        ...atlas,
        processes: Array.from({ length: 201 }, (_, i) =>
          process(`P${i}`, 'X', 'low', ['8.5.1']),
        ),
      }),
    ).toThrow();
    expect(() =>
      planAuditProgram({
        ...atlas,
        processes: [
          process(
            'P1',
            'X',
            'low',
            Array.from({ length: 61 }, () => '8.5.1'),
          ),
        ],
      }),
    ).toThrow();
  });
});

describe('validateProgram catches tampered programmes', () => {
  const program = planAuditProgram(atlas);
  const tamper = (change: (p: typeof program) => void) => {
    const copy = structuredClone(program);
    change(copy);
    return validateProgram(atlas, copy);
  };

  it.each([
    [
      'an auditor from the audited department',
      (p: typeof program) =>
        (p.audits.find((a) => a.processId === 'P-QA')!.auditorId =
          'aud-quality'),
      /not independent/,
    ],
    [
      'an unqualified auditor',
      (p: typeof program) => (p.audits[0]!.auditorId = 'nobody'),
      /unknown auditor/,
    ],
    [
      'a month outside the cycle',
      (p: typeof program) => (p.audits[0]!.month = '2028-01'),
      /outside the cycle/,
    ],
    [
      'a missing audit',
      (p: typeof program) => p.audits.pop(),
      /audits planned, expected|coverage matrix/,
    ],
    [
      'an unknown process',
      (p: typeof program) => (p.audits[0]!.processId = 'P-X'),
      /unknown process/,
    ],
    [
      'a clause the process does not own',
      (p: typeof program) => p.audits[0]!.clauses.push('8.3'),
      /are not the in-scope clauses/,
    ],
    [
      'a dropped clause',
      (p: typeof program) => p.audits[0]!.clauses.pop(),
      /are not the in-scope clauses/,
    ],
    [
      'an audit emptied of clauses and questions',
      (p: typeof program) =>
        Object.assign(p.audits[0]!, { clauses: [], checklist: [] }),
      /are not the in-scope clauses/,
    ],
    [
      'a checklist question replaced',
      (p: typeof program) =>
        (p.audits[0]!.checklist[0]!.question = 'Is everything fine?'),
      /checklist does not match/,
    ],
    [
      'repeat audits in the same window',
      (p: typeof program) => {
        const mfg = p.audits.filter((a) => a.processId === 'P-MFG');
        mfg[1]!.month = mfg[0]!.month;
      },
      /audit \d of 3 is in/,
    ],
    [
      'an unstaffed audit without an issue',
      (p: typeof program) => (p.audits[0]!.auditorId = null),
      /no no-available-auditor issue/,
    ],
    [
      'an unstaffed audit with a false no-available-auditor issue',
      (p: typeof program) => {
        const audit = p.audits[0]!;
        audit.auditorId = null;
        p.issues.push({
          code: 'no-available-auditor',
          processId: audit.processId,
          auditId: audit.id,
          message: 'fake',
        } as (typeof p.issues)[number]);
      },
      /left unstaffed although .* had capacity/,
    ],
    [
      'an unstaffed audit blamed on independence while independent auditors exist',
      (p: typeof program) => {
        const audit = p.audits[0]!;
        audit.auditorId = null;
        p.issues.push({
          code: 'no-independent-auditor',
          processId: audit.processId,
          auditId: audit.id,
          message: 'fake',
        } as (typeof p.issues)[number]);
      },
      /no no-available-auditor issue/,
    ],
    [
      'an uncovered clause without an issue',
      (p: typeof program) => {
        const a = p.audits.find((x) => x.processId === 'P-ENG')!;
        a.clauses = a.clauses.filter((c) => c !== '8.3');
      },
      /uncovered clause 8.3 has no issue|coverage/,
    ],
    [
      'a truncated checklist',
      (p: typeof program) => p.audits[0]!.checklist.pop(),
      /checklist does not match/,
    ],
    [
      'an edited coverage matrix',
      (p: typeof program) => p.coverage.uncovered.push('4.1'),
      /coverage matrix/,
    ],
  ])('%s', (_name, change, message) => {
    expect(tamper(change).join('\n')).toMatch(message);
  });

  it('an overbooked auditor', () => {
    const copy = structuredClone(program);
    for (const audit of copy.audits) {
      audit.month = '2027-03';
      audit.auditorId = 'aud-logistics';
    }
    expect(validateProgram(atlas, copy).join('\n')).toMatch(
      /more than 1 audits in 2027-03/,
    );
  });

  it('an auditor without the standard', () => {
    const request: AuditProgramRequest = { ...atlas, standard: 'IATF16949' };
    const copy = structuredClone(planAuditProgram(request));
    copy.audits.find((a) => a.processId === 'P-ENG')!.auditorId = 'aud-hr';
    expect(validateProgram(request, copy).join('\n')).toMatch(
      /not qualified for IATF16949/,
    );
  });
});

describe('property: random programmes always validate', () => {
  /** Deterministic generator (mulberry32) so failures are reproducible. */
  function random(seed: number) {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('holds for 300 seeded requests', () => {
    const departments = [
      'Production',
      'Quality',
      'Purchasing',
      'Engineering',
      'Logistics',
      'HR',
    ];
    const risks = ['high', 'medium', 'low'] as const;
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed);
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
      const standard = r() < 0.5 ? 'ISO9001' : 'IATF16949';
      const pool = standard === 'ISO9001' ? ISO_CLAUSES : IATF_CLAUSES;
      const request: AuditProgramRequest = {
        standard,
        startMonth: `2027-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}`,
        months: 1 + Math.floor(r() * 24),
        auditsPerCycle: {
          high: 1 + Math.floor(r() * 4),
          medium: 1 + Math.floor(r() * 2),
          low: 1,
        },
        processes: Array.from({ length: 1 + Math.floor(r() * 8) }, (_, i) =>
          process(
            `P${i}`,
            pick(departments),
            pick(risks),
            Array.from({ length: 1 + Math.floor(r() * 6) }, () =>
              r() < 0.05 ? '99.1' : pick(IATF_CLAUSES),
            ),
          ),
        ),
        auditors: Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) =>
          auditor(
            `a${i}`,
            pick(departments),
            [pick(['ISO9001', 'IATF16949'] as const)],
            1 + Math.floor(r() * 3),
          ),
        ),
      };
      const program = planAuditProgram(request);
      expect(validateProgram(request, program), `seed ${seed}`).toEqual([]);
      // Every unstaffed audit is explained by an issue on its process.
      for (const audit of program.audits.filter((a) => a.auditorId === null)) {
        const explained = program.issues.some(
          (i) =>
            i.processId === audit.processId &&
            (i.code === 'no-available-auditor' ||
              i.code === 'no-independent-auditor'),
        );
        expect(explained, `seed ${seed} ${audit.id}`).toBe(true);
      }
      expect(
        program.coverage.uncovered.every((c) => pool.includes(c)),
        `seed ${seed}`,
      ).toBe(true);
    }
  });
});
