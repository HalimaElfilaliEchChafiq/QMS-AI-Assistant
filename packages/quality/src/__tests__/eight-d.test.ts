import { describe, expect, it } from 'vitest';

import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  LLMProvider,
} from '@kit/llm/providers';

import {
  type EightDReportInput,
  EightDReportSchema,
  ISHIKAWA_CATEGORIES,
  ROOT_CAUSE_JSON_SCHEMA,
  type RootCauseAnalysis,
  RootCauseAnalysisSchema,
  checkEightD,
  draftRootCause,
  rootCauseMessages,
} from '../eight-d';

function scripted(...answers: string[]) {
  const calls: Array<{ messages: ChatMessage[]; options?: ChatOptions }> = [];
  const llm: LLMProvider = {
    name: 'ollama',
    model: 'fake',
    async chat(messages, options): Promise<ChatResponse> {
      calls.push({ messages, options });
      const content = answers.shift();
      if (content === undefined) throw new Error('unexpected call');
      return {
        content,
        model: 'fake',
        provider: 'ollama',
        inputTokens: null,
        outputTokens: null,
        latencyMs: 1,
      };
    },
    chatStream() {
      throw new Error('not used');
    },
  };
  return { llm, calls };
}

const analysis: RootCauseAnalysis = {
  occurrence: {
    problem: 'Bearing pressed 0.3 mm short of depth on water pump housing',
    steps: [
      {
        why: 'Why was the bearing short of depth?',
        because: 'The press stopped before the programmed stroke.',
      },
      {
        why: 'Why did the press stop early?',
        because: 'The mechanical stop block was worn by 0.3 mm.',
      },
      {
        why: 'Why was the stop block worn?',
        because: 'The block is not in the preventive maintenance plan.',
      },
    ],
  },
  escape: {
    problem: 'Short bearings were not detected at OP20',
    steps: [
      {
        why: 'Why did the force monitor not reject the parts?',
        because: 'The force window was widened during a trial.',
      },
      {
        why: 'Why was the window left wide?',
        because: 'Trial settings are not reset by a checklist.',
      },
      {
        why: 'Why is there no reset checklist?',
        because: 'The trial procedure does not cover monitoring limits.',
      },
    ],
  },
  ishikawa: {
    effect: 'Bearing short of depth',
    causes: {
      man: [],
      machine: ['Worn stop block'],
      method: ['Trial settings not reset'],
      material: [],
      measurement: ['Force window too wide'],
      environment: [],
    },
  },
};

const complete: EightDReportInput = {
  complaint: {
    reference: 'CC-2027-014',
    customer: 'Northline Pumps',
    part: 'WP-220 housing',
    receivedOn: '2027-02-03',
  },
  d1Team: {
    leader: 'Quality engineer',
    members: [
      { name: 'A. Moreau', role: 'Quality' },
      { name: 'K. Brandt', role: 'Production' },
    ],
  },
  d2Problem: {
    what: 'Bearing short of depth',
    where: 'Customer line',
    when: 'Week 5',
    howMany: '14 of 2,400',
    howDetected: 'Customer end-of-line noise test',
  },
  d3Containment: [
    {
      action: 'Sort stock at plant and customer',
      owner: 'Quality',
      due: '2027-02-04',
      verified: true,
    },
  ],
  d4RootCause: {
    ...analysis,
    verifiedBy: 'Defect reproduced with the worn block on the trial press',
  },
  d5Actions: [
    {
      action: 'Add stop block to preventive maintenance',
      owner: 'Maintenance',
      due: '2027-02-20',
      addresses: 'occurrence',
    },
    {
      action: 'Lock force window and add reset checklist',
      owner: 'Engineering',
      due: '2027-02-15',
      addresses: 'escape',
    },
  ],
  d6Implementation: [
    {
      actionIndex: 0,
      implementedOn: '2027-02-18',
      effectiveness: 'No short parts in 6 weeks',
    },
    {
      actionIndex: 1,
      implementedOn: '2027-02-14',
      effectiveness: 'Window audit passed',
    },
  ],
  d7Prevention: {
    pfmeaReviewed: true,
    controlPlanReviewed: true,
    lessonsLearned: 'Trial settings need a reset step',
    similarProducts: 'WP-180 and WP-300 lines checked',
  },
  d8Closure: { closedOn: '2027-04-01', teamRecognised: true },
};

const draft = (input: EightDReportInput) => EightDReportSchema.parse(input);

describe('schemas', () => {
  it('accepts a complete analysis and rejects chains outside 3-7 steps', () => {
    expect(RootCauseAnalysisSchema.safeParse(analysis).success).toBe(true);
    const short = {
      ...analysis,
      occurrence: {
        ...analysis.occurrence,
        steps: analysis.occurrence.steps.slice(0, 2),
      },
    };
    expect(RootCauseAnalysisSchema.safeParse(short).success).toBe(false);
  });

  it('fills an empty draft with defaults so every discipline can be checked', () => {
    const empty = draft({
      complaint: complete.complaint,
      d2Problem: {},
      d7Prevention: {},
      d8Closure: {},
      d1Team: {},
    });
    expect(empty.d3Containment).toEqual([]);
    expect(empty.d4RootCause).toBeNull();
  });

  it('keeps the JSON schema in step with the six Ishikawa categories', () => {
    expect(
      ROOT_CAUSE_JSON_SCHEMA.properties.ishikawa.properties.causes.required,
    ).toEqual([...ISHIKAWA_CATEGORIES]);
  });
});

describe('checkEightD', () => {
  it('passes a complete 8D', () => {
    expect(checkEightD(draft(complete)).filter((c) => !c.complete)).toEqual([]);
  });

  it('lists the gaps of an empty draft and blocks D4-D8', () => {
    const checks = checkEightD(
      draft({
        complaint: complete.complaint,
        d1Team: {},
        d2Problem: {},
        d7Prevention: {},
        d8Closure: {},
      }),
    );
    expect(checks.every((c) => !c.complete)).toBe(true);
    expect(checks[0]!.gaps).toEqual([
      'Name a team leader.',
      'Name at least 2 team members with their roles.',
    ]);
    expect(checks[1]!.gaps).toHaveLength(5);
    expect(checks[3]!.gaps.at(-1)).toBe('Complete D1, D2, D3 first.');
  });

  it('lets D1-D3 progress independently', () => {
    const checks = checkEightD(
      draft({ ...complete, d1Team: { leader: '', members: [] } }),
    );
    expect(checks.slice(0, 3).map((c) => c.complete)).toEqual([
      false,
      true,
      true,
    ]);
    expect(checks[3]!.gaps).toEqual(['Complete D1 first.']);
  });

  it('requires verified containment', () => {
    const checks = checkEightD(
      draft({
        ...complete,
        d3Containment: [{ ...complete.d3Containment![0]!, verified: false }],
      }),
    );
    expect(checks[2]!.gaps).toEqual([
      'Verify the effectiveness of every containment action.',
    ]);
  });

  it('requires verified root causes and candidate causes', () => {
    const empty = Object.fromEntries(
      ISHIKAWA_CATEGORIES.map((c) => [c, [] as string[]]),
    ) as RootCauseAnalysis['ishikawa']['causes'];
    const checks = checkEightD(
      draft({
        ...complete,
        d4RootCause: {
          ...analysis,
          ishikawa: { effect: 'x', causes: empty },
          verifiedBy: '',
        },
      }),
    );
    expect(checks[3]!.gaps).toEqual([
      'State how the root causes were verified (for example by reproducing the defect).',
      'List candidate causes in the Ishikawa diagram.',
    ]);
    expect(
      checkEightD(draft({ ...complete, d4RootCause: null }))[3]!.gaps,
    ).toEqual(['Analyse the occurrence and escape root causes.']);
  });

  it('requires an action for each root cause and an implementation record for each action', () => {
    const checks = checkEightD(
      draft({
        ...complete,
        d5Actions: [complete.d5Actions![0]!],
        d6Implementation: [
          complete.d6Implementation![0]!,
          { actionIndex: 4, implementedOn: '2027-02-01', effectiveness: 'x' },
        ],
      }),
    );
    expect(checks[4]!.gaps).toEqual([
      'Add a corrective action for the escape root cause.',
    ]);
    expect(checks[5]!.gaps[0]).toBe(
      'Implementation record refers to action 5, which does not exist.',
    );
    const none = checkEightD(
      draft({ ...complete, d5Actions: [], d6Implementation: [] }),
    );
    expect(none[5]!.gaps[0]).toBe('No corrective action to implement yet.');
  });

  it('requires the PFMEA and control plan review before closure', () => {
    const checks = checkEightD(
      draft({
        ...complete,
        d7Prevention: {
          pfmeaReviewed: false,
          controlPlanReviewed: false,
          lessonsLearned: '',
          similarProducts: '',
        },
      }),
    );
    expect(checks[6]!.gaps).toHaveLength(4);
    expect(checks[7]!).toMatchObject({
      complete: false,
      gaps: ['Complete D7 first.'],
    });
  });

  it('checks the closure date', () => {
    expect(
      checkEightD(draft({ ...complete, d8Closure: { closedOn: null } }))[7]!
        .gaps,
    ).toEqual(['Set the closure date.']);
    expect(
      checkEightD(
        draft({ ...complete, d8Closure: { closedOn: '2027-01-01' } }),
      )[7]!.gaps,
    ).toEqual(['The closure date is before the complaint was received.']);
  });

  it('rejects dates that are not on the calendar', () => {
    const bad = {
      ...complete,
      complaint: { ...complete.complaint, receivedOn: '2027-02-30' },
    };
    expect(EightDReportSchema.safeParse(bad).success).toBe(false);
    expect(
      EightDReportSchema.safeParse({
        ...complete,
        d8Closure: { closedOn: '2027-13-01' },
      }).success,
    ).toBe(false);
  });

  it('flags containment and implementation dates before the complaint', () => {
    const early = draft({
      ...complete,
      d3Containment: [
        {
          action: 'Sort stock',
          owner: 'Quality',
          due: '2027-01-30',
          verified: true,
        },
      ],
      d6Implementation: [
        {
          actionIndex: 0,
          implementedOn: '2027-01-10',
          effectiveness: 'No short parts',
        },
        {
          actionIndex: 1,
          implementedOn: '2027-02-14',
          effectiveness: 'Window audit passed',
        },
      ],
    });
    const checks = checkEightD(early);
    expect(checks[2]!.gaps).toEqual([
      'Containment action 1 is due before the complaint was received.',
    ]);
    expect(checks[5]!.gaps).toContain(
      'Action 1 is recorded as implemented before the complaint was received.',
    );
  });
});

describe('draftRootCause', () => {
  it('builds a prompt from the problem and references', () => {
    const [system, user] = rootCauseMessages({
      part: 'WP-220',
      problem: 'Short bearing',
      where: 'Customer',
      howDetected: 'Noise test',
      referenceContext: '[1] WI-OP20',
    });
    expect(system!.content).toMatch(/not at a person/);
    expect(user!.content).toBe(
      'Part: WP-220\nProblem: Short bearing\nWhere found: Customer\nHow detected: Noise test\n\nRelevant plant documents:\n[1] WI-OP20',
    );
    expect(rootCauseMessages({ part: 'P', problem: 'X' })[1]!.content).toBe(
      'Part: P\nProblem: X',
    );
  });

  it('returns a valid first draft without repair', async () => {
    const { llm, calls } = scripted(JSON.stringify(analysis));
    expect(
      await draftRootCause(llm, { part: 'WP-220', problem: 'Short bearing' }),
    ).toEqual({ analysis, issues: [], repairRequested: false });
    expect(calls[0]!.options?.jsonSchema).toBe(ROOT_CAUSE_JSON_SCHEMA);
  });

  it('repairs invalid JSON, schema errors and repeated steps once', async () => {
    const repeated = {
      ...analysis,
      escape: {
        ...analysis.escape,
        steps: [
          analysis.escape.steps[0]!,
          analysis.escape.steps[0]!,
          analysis.escape.steps[1]!,
        ],
      },
    };
    for (const bad of [
      '{not json',
      JSON.stringify({ occurrence: analysis.occurrence }),
      JSON.stringify(repeated),
    ]) {
      const { llm, calls } = scripted(bad, JSON.stringify(analysis));
      const result = await draftRootCause(llm, {
        part: 'WP-220',
        problem: 'Short bearing',
      });
      expect(result).toMatchObject({ analysis, repairRequested: true });
      expect(calls[1]!.messages.at(-1)!.content).toMatch(/^Fix these problems/);
    }
  });

  it('reports the remaining issues when the repair also fails', async () => {
    const { llm } = scripted('{}', '{}');
    const result = await draftRootCause(llm, { part: 'P', problem: 'X' });
    expect(result.analysis).toBeNull();
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.repairRequested).toBe(true);
  });
});
