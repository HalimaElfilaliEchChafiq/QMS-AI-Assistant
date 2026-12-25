import { type APIRequestContext, expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { signIn } from './sign-in';

/**
 * Weeks of earlier use before the demo is filmed: conversations, procedure
 * checklists and insights, produced by the real API and the local model, so
 * the sidebar, the memory of the user and the audit trail are the product's
 * own output. scripts/record_demo.py runs this after a fresh demo seed and
 * then moves each record back to the day listed here (`daysAgo`), using the
 * ids written to history.json. Nothing is filmed.
 *   DEMO_OUT=<dir> RECORD_BASE_URL=http://localhost:3101 \
 *     pnpm --filter web-e2e exec playwright test -c recording demo-history
 */

const OUT = process.env.DEMO_OUT ?? resolve(__dirname, '../test-results/demo');
const MODEL_TIMEOUT_MS = 4 * 60_000;
/** Memory facts are extracted after the answer returns; give the last ones time to land. */
const MEMORY_SETTLE_MS = 20_000;

interface Conversation {
  daysAgo: number;
  questions: string[];
}

/** Questions a quality engineer on the HSG-100 housing line would ask over a month. */
export const HISTORY: readonly Conversation[] = [
  {
    daysAgo: 34,
    questions: [
      'I am the quality engineer for the HSG-100 pump housing line. What does our control plan require for the bore diameter check?',
      'Which gauge do we use for that check, and how often?',
    ],
  },
  {
    daysAgo: 27,
    questions: [
      'What did the March internal audit find in machining?',
      'Which of those findings are still open?',
    ],
  },
  {
    daysAgo: 19,
    questions: [
      'How many appraisers, parts and trials do we use for a gauge R&R study?',
      'What %GRR is acceptable for a gauge on my line?',
    ],
  },
  {
    daysAgo: 12,
    questions: [
      'If suspect HSG-100 housings may have shipped to Northwind Motors, how fast must we tell them?',
    ],
  },
  {
    daysAgo: 6,
    questions: [
      'When does a process change on the housing line need a new PPAP submission?',
    ],
  },
  {
    daysAgo: 2,
    questions: [
      'What torque check applies to the pump cover screws on assembly line 3?',
    ],
  },
];

export const CHECKLISTS = [
  {
    daysAgo: 15,
    standard: 'IATF16949',
    processScope:
      'Calibration and measurement system analysis for machining gauges',
  },
  {
    daysAgo: 9,
    standard: 'ISO9001',
    processScope: 'Final inspection and packaging of HSG-100 housings',
  },
] as const;

export const INSIGHTS_DAYS_AGO = 4;

async function ask(
  request: APIRequestContext,
  message: string,
  sessionId?: string,
): Promise<string> {
  const response = await request.post('/api/chat', {
    data: { message, sessionId },
    timeout: MODEL_TIMEOUT_MS,
  });
  expect(response.ok(), await response.text()).toBe(true);
  const body = (await response.json()) as { sessionId?: string };
  if (!body.sessionId) throw new Error('The chat API returned no session id.');
  return body.sessionId;
}

test('history', async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const context = await browser.newContext({ recordVideo: undefined });
  const page = await context.newPage();
  await signIn(page);
  const request = page.request;

  const sessions: Array<{ id: string; daysAgo: number }> = [];
  for (const conversation of HISTORY) {
    let id: string | undefined;
    for (const question of conversation.questions)
      id = await ask(request, question, id);
    sessions.push({ id: id!, daysAgo: conversation.daysAgo });
  }

  for (const checklist of CHECKLISTS) {
    const response = await request.post('/api/qms/audit/checklist', {
      data: {
        standard: checklist.standard,
        processScope: checklist.processScope,
      },
      timeout: MODEL_TIMEOUT_MS,
    });
    expect(response.ok(), await response.text()).toBe(true);
  }

  const insights = await request.post('/api/qms/insights', {
    timeout: MODEL_TIMEOUT_MS,
  });
  expect(insights.ok(), await insights.text()).toBe(true);

  await page.waitForTimeout(MEMORY_SETTLE_MS);
  writeFileSync(
    resolve(OUT, 'history.json'),
    `${JSON.stringify(
      {
        sessions,
        checklists: CHECKLISTS,
        questions: HISTORY.flatMap((c) =>
          c.questions.map((q) => ({ question: q, daysAgo: c.daysAgo })),
        ),
        insightsDaysAgo: INSIGHTS_DAYS_AGO,
      },
      null,
      2,
    )}\n`,
  );
  await context.close();
});
