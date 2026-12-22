/**
 * 8D problem solving: typed D1-D8 report, 5-Why chains and an Ishikawa
 * diagram as editable structured data, deterministic discipline checks, and
 * a model-drafted root-cause analysis that is validated and repaired once.
 *
 * The checks encode common 8D practice (as in the AIAG CQI-20 guideline and
 * IATF 16949 clause 10.2.3 summaries): separate occurrence and escape root
 * causes, an action for each, verified containment before root-cause work
 * closes, and the PFMEA and control plan reviewed before closure.
 */
import { z } from 'zod';

import {
  type ChatMessage,
  type LLMProvider,
  parseJsonAnswer,
} from '@kit/llm/providers';

export const MIN_WHYS = 3;
export const MAX_WHYS = 7;
export const MIN_TEAM = 2;
const MAX_TEXT = 600;
const MAX_CAUSES_PER_CATEGORY = 6;
const MAX_OUTPUT_TOKENS = 1800;
const MAX_ECHOED_ANSWER = 3000;
const MAX_REPAIR_ISSUES = 10;

const text = z.string().trim().min(1).max(MAX_TEXT);
/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, 'not a calendar date');

export const ISHIKAWA_CATEGORIES = [
  'man',
  'machine',
  'method',
  'material',
  'measurement',
  'environment',
] as const;
export type IshikawaCategory = (typeof ISHIKAWA_CATEGORIES)[number];
export const ISHIKAWA_LABELS: Record<IshikawaCategory, string> = {
  man: 'People',
  machine: 'Machine',
  method: 'Method',
  material: 'Material',
  measurement: 'Measurement',
  environment: 'Environment',
};

export const WhyStepSchema = z.object({ why: text, because: text });
export const FiveWhySchema = z.object({
  /** The starting point: the problem (occurrence) or why it was not detected (escape). */
  problem: text,
  steps: z.array(WhyStepSchema).min(MIN_WHYS).max(MAX_WHYS),
});
export type FiveWhy = z.infer<typeof FiveWhySchema>;

export const IshikawaSchema = z.object({
  effect: text,
  causes: z.object(
    Object.fromEntries(
      ISHIKAWA_CATEGORIES.map((c) => [
        c,
        z.array(text).max(MAX_CAUSES_PER_CATEGORY),
      ]),
    ) as Record<IshikawaCategory, z.ZodArray<typeof text>>,
  ),
});
export type Ishikawa = z.infer<typeof IshikawaSchema>;

export const RootCauseAnalysisSchema = z.object({
  occurrence: FiveWhySchema,
  escape: FiveWhySchema,
  ishikawa: IshikawaSchema,
});
export type RootCauseAnalysis = z.infer<typeof RootCauseAnalysisSchema>;

const action = z.object({ action: text, owner: text, due: isoDate });

export const EightDReportSchema = z.object({
  complaint: z.object({
    reference: text,
    customer: text,
    part: text,
    receivedOn: isoDate,
  }),
  d1Team: z.object({
    leader: z.string().trim().max(MAX_TEXT).default(''),
    members: z.array(z.object({ name: text, role: text })).default([]),
  }),
  d2Problem: z.object({
    what: z.string().trim().max(MAX_TEXT).default(''),
    where: z.string().trim().max(MAX_TEXT).default(''),
    when: z.string().trim().max(MAX_TEXT).default(''),
    howMany: z.string().trim().max(MAX_TEXT).default(''),
    howDetected: z.string().trim().max(MAX_TEXT).default(''),
  }),
  d3Containment: z
    .array(action.extend({ verified: z.boolean().default(false) }))
    .default([]),
  d4RootCause: RootCauseAnalysisSchema.extend({
    verifiedBy: z.string().trim().max(MAX_TEXT).default(''),
  })
    .nullable()
    .default(null),
  d5Actions: z
    .array(action.extend({ addresses: z.enum(['occurrence', 'escape']) }))
    .default([]),
  d6Implementation: z
    .array(
      z.object({
        actionIndex: z.number().int().min(0),
        implementedOn: isoDate,
        effectiveness: text,
      }),
    )
    .default([]),
  d7Prevention: z.object({
    pfmeaReviewed: z.boolean().default(false),
    controlPlanReviewed: z.boolean().default(false),
    lessonsLearned: z.string().trim().max(MAX_TEXT).default(''),
    similarProducts: z.string().trim().max(MAX_TEXT).default(''),
  }),
  d8Closure: z.object({
    closedOn: isoDate.nullable().default(null),
    teamRecognised: z.boolean().default(false),
  }),
});
export type EightDReport = z.infer<typeof EightDReportSchema>;
export type EightDReportInput = z.input<typeof EightDReportSchema>;

export const DISCIPLINES = [
  'D1',
  'D2',
  'D3',
  'D4',
  'D5',
  'D6',
  'D7',
  'D8',
] as const;
/** Index of D4: team, problem description and containment may proceed together. */
const FIRST_SEQUENTIAL = 3;
export type Discipline = (typeof DISCIPLINES)[number];

export interface DateIssue {
  path: string;
  message: string;
}

/**
 * Dates that lie after `today` (ISO YYYY-MM-DD, the plant's date): a complaint
 * cannot be received, an action implemented or a report closed in the future.
 * ISO dates compare correctly as strings.
 */
export function futureDates(report: EightDReport, today: string): DateIssue[] {
  const issues: DateIssue[] = [];
  const check = (path: string, value: string | null, what: string) => {
    if (value && value > today)
      issues.push({ path, message: `${what} cannot be after today.` });
  };
  check(
    'complaint.receivedOn',
    report.complaint.receivedOn,
    'The received date',
  );
  report.d6Implementation.forEach((r, i) =>
    check(
      `d6Implementation.${i}.implementedOn`,
      r.implementedOn,
      'The implementation date',
    ),
  );
  check('d8Closure.closedOn', report.d8Closure.closedOn, 'The closure date');
  return issues;
}

export interface DisciplineCheck {
  discipline: Discipline;
  complete: boolean;
  /** What is missing, in the words a quality engineer would use. */
  gaps: string[];
}

/**
 * Checks every discipline. A discipline is complete when it has no gaps of
 * its own and every earlier discipline it depends on is complete.
 */
export function checkEightD(report: EightDReport): DisciplineCheck[] {
  const gaps: Record<Discipline, string[]> = {
    D1: [],
    D2: [],
    D3: [],
    D4: [],
    D5: [],
    D6: [],
    D7: [],
    D8: [],
  };
  const {
    d1Team,
    d2Problem,
    d3Containment,
    d4RootCause,
    d5Actions,
    d6Implementation,
    d7Prevention,
    d8Closure,
  } = report;

  if (!d1Team.leader) gaps.D1.push('Name a team leader.');
  if (d1Team.members.length < MIN_TEAM)
    gaps.D1.push(`Name at least ${MIN_TEAM} team members with their roles.`);

  for (const [field, label] of [
    ['what', 'what the defect is'],
    ['where', 'where it was found'],
    ['when', 'when it occurred'],
    ['howMany', 'how many parts are affected'],
    ['howDetected', 'how it was detected'],
  ] as const) {
    if (!d2Problem[field]) gaps.D2.push(`Describe ${label}.`);
  }

  if (d3Containment.length === 0)
    gaps.D3.push('Add at least one containment action.');
  else if (!d3Containment.every((a) => a.verified))
    gaps.D3.push('Verify the effectiveness of every containment action.');
  d3Containment.forEach((a, i) => {
    if (a.due < report.complaint.receivedOn)
      gaps.D3.push(
        `Containment action ${i + 1} is due before the complaint was received.`,
      );
  });

  if (!d4RootCause)
    gaps.D4.push('Analyse the occurrence and escape root causes.');
  else {
    if (!d4RootCause.verifiedBy)
      gaps.D4.push(
        'State how the root causes were verified (for example by reproducing the defect).',
      );
    if (
      ISHIKAWA_CATEGORIES.every(
        (c) => d4RootCause.ishikawa.causes[c].length === 0,
      )
    )
      gaps.D4.push('List candidate causes in the Ishikawa diagram.');
  }

  for (const kind of ['occurrence', 'escape'] as const) {
    if (!d5Actions.some((a) => a.addresses === kind))
      gaps.D5.push(`Add a corrective action for the ${kind} root cause.`);
  }

  const implemented = new Set(d6Implementation.map((i) => i.actionIndex));
  for (const index of implemented) {
    if (index >= d5Actions.length)
      gaps.D6.push(
        `Implementation record refers to action ${index + 1}, which does not exist.`,
      );
  }
  d6Implementation.forEach((record) => {
    if (record.implementedOn < report.complaint.receivedOn) {
      gaps.D6.push(
        `Action ${record.actionIndex + 1} is recorded as implemented before the complaint was received.`,
      );
    }
  });
  d5Actions.forEach((a, i) => {
    if (!implemented.has(i))
      gaps.D6.push(
        `Record the implementation and effectiveness of action ${i + 1} (${a.action}).`,
      );
  });
  if (d5Actions.length === 0)
    gaps.D6.push('No corrective action to implement yet.');

  if (!d7Prevention.pfmeaReviewed)
    gaps.D7.push('Review the PFMEA for the failure mode and its causes.');
  if (!d7Prevention.controlPlanReviewed)
    gaps.D7.push('Review the control plan for the new or changed controls.');
  if (!d7Prevention.lessonsLearned) gaps.D7.push('Record the lessons learned.');
  if (!d7Prevention.similarProducts)
    gaps.D7.push('State which similar products or processes were checked.');

  if (!d8Closure.closedOn) gaps.D8.push('Set the closure date.');
  else if (d8Closure.closedOn < report.complaint.receivedOn)
    gaps.D8.push('The closure date is before the complaint was received.');

  const checks: DisciplineCheck[] = [];
  let previousComplete = true;
  for (const [index, discipline] of DISCIPLINES.entries()) {
    // D1-D3 can run in parallel; from D4 on each discipline needs all earlier ones.
    const incomplete: string[] = checks
      .filter((c) => !c.complete)
      .map((c) => c.discipline);
    const blocking: string[] =
      index >= FIRST_SEQUENTIAL && !previousComplete
        ? [`Complete ${incomplete.join(', ')} first.`]
        : [];
    const own = gaps[discipline];
    const complete: boolean = own.length === 0 && blocking.length === 0;
    checks.push({ discipline, complete, gaps: [...own, ...blocking] });
    previousComplete &&= complete;
  }
  return checks;
}

/** JSON schema handed to the model for the root-cause draft. */
export const ROOT_CAUSE_JSON_SCHEMA = (() => {
  const str = { type: 'string' };
  const fiveWhy = {
    type: 'object',
    properties: {
      problem: str,
      steps: {
        type: 'array',
        minItems: MIN_WHYS,
        maxItems: MAX_WHYS,
        items: {
          type: 'object',
          properties: { why: str, because: str },
          required: ['why', 'because'],
          additionalProperties: false,
        },
      },
    },
    required: ['problem', 'steps'],
    additionalProperties: false,
  };
  return {
    type: 'object',
    properties: {
      occurrence: fiveWhy,
      escape: fiveWhy,
      ishikawa: {
        type: 'object',
        properties: {
          effect: str,
          causes: {
            type: 'object',
            properties: Object.fromEntries(
              ISHIKAWA_CATEGORIES.map((c) => [
                c,
                {
                  type: 'array',
                  maxItems: MAX_CAUSES_PER_CATEGORY,
                  items: str,
                },
              ]),
            ),
            required: [...ISHIKAWA_CATEGORIES],
            additionalProperties: false,
          },
        },
        required: ['effect', 'causes'],
        additionalProperties: false,
      },
    },
    required: ['occurrence', 'escape', 'ishikawa'],
    additionalProperties: false,
  } as const;
})();

export const ROOT_CAUSE_SYSTEM_PROMPT = `You are a quality engineer leading the root-cause step (D4) of an 8D for an automotive supplier.

Produce:
- "occurrence": a 5-Why chain explaining why the defect was produced. Start from the problem statement; each "because" answers its "why" and becomes the subject of the next "why". Stop at a cause the plant can act on (a process, method or system cause), not at a person.
- "escape": a 5-Why chain explaining why the defect was not detected before it left the plant.
- "ishikawa": candidate causes under people, machine, method, material, measurement and environment. Short phrases; leave a category empty rather than invent.
Between ${MIN_WHYS} and ${MAX_WHYS} steps per chain. Use only facts from the problem description and plausible engineering hypotheses; mark hypotheses with "(to verify)". Answer with a JSON object only.`;

export interface RootCauseRequest {
  part: string;
  problem: string;
  where?: string;
  howDetected?: string;
  /** Reference excerpts the user may read, already formatted. */
  referenceContext?: string;
}

export function rootCauseMessages(request: RootCauseRequest): ChatMessage[] {
  const lines = [`Part: ${request.part}`, `Problem: ${request.problem}`];
  if (request.where) lines.push(`Where found: ${request.where}`);
  if (request.howDetected) lines.push(`How detected: ${request.howDetected}`);
  if (request.referenceContext)
    lines.push('', 'Relevant plant documents:', request.referenceContext);
  return [
    { role: 'system', content: ROOT_CAUSE_SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n') },
  ];
}

export interface RootCauseDraft {
  analysis: RootCauseAnalysis | null;
  issues: string[];
  repairRequested: boolean;
}

function validateDraft(content: string): {
  analysis: RootCauseAnalysis | null;
  issues: string[];
} {
  let json: unknown;
  try {
    json = parseJsonAnswer(content);
  } catch (error) {
    return {
      analysis: null,
      issues: [
        `Your answer was not valid JSON (${error instanceof Error ? error.message : 'parse error'}).`,
      ],
    };
  }
  const parsed = RootCauseAnalysisSchema.safeParse(json);
  if (!parsed.success)
    return {
      analysis: null,
      issues: parsed.error.issues
        .slice(0, MAX_REPAIR_ISSUES)
        .map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`),
    };
  const issues: string[] = [];
  for (const chain of ['occurrence', 'escape'] as const) {
    const steps = parsed.data[chain].steps;
    const repeated = steps.findIndex(
      (s, i) =>
        steps.findIndex(
          (t) => t.because.toLowerCase() === s.because.toLowerCase(),
        ) !== i,
    );
    if (repeated >= 0)
      issues.push(
        `${chain}.steps.${repeated}: the answer repeats an earlier step; go one level deeper instead.`,
      );
  }
  return issues.length
    ? { analysis: null, issues }
    : { analysis: parsed.data, issues: [] };
}

/** Drafts the 5-Why chains and Ishikawa diagram; asks once for a repair when the draft is invalid. */
export async function draftRootCause(
  llm: LLMProvider,
  request: RootCauseRequest,
  signal?: AbortSignal,
): Promise<RootCauseDraft> {
  const messages = rootCauseMessages(request);
  const first = await llm.chat(messages, {
    jsonSchema: ROOT_CAUSE_JSON_SCHEMA,
    maxTokens: MAX_OUTPUT_TOKENS,
    signal,
  });
  const firstResult = validateDraft(first.content);
  if (firstResult.analysis) return { ...firstResult, repairRequested: false };

  const second = await llm.chat(
    [
      ...messages,
      { role: 'assistant', content: first.content.slice(0, MAX_ECHOED_ANSWER) },
      {
        role: 'user',
        content: `Fix these problems and answer again with the complete JSON object:\n${firstResult.issues.join('\n')}`,
      },
    ],
    {
      jsonSchema: ROOT_CAUSE_JSON_SCHEMA,
      maxTokens: MAX_OUTPUT_TOKENS,
      signal,
    },
  );
  return { ...validateDraft(second.content), repairRequested: true };
}
