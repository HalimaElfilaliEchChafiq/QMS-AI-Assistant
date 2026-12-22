import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { ChatResponse, LLMProvider } from '@kit/llm/providers';

import { loadCorpus } from '../corpus';
import {
  type VerifierRecord,
  isCorrect,
  loadVerifierCases,
  runVerifierEval,
  summarizeVerifier,
} from '../verifier-eval';
import { loadVerifierRuns, renderVerifierMarkdown } from '../verifier-report';

const corpus = loadCorpus();

const record = (over: Partial<VerifierRecord>): VerifierRecord => ({
  id: 'V1',
  clause: '7.2',
  document: 'd.md',
  expected: 'addressed',
  status: 'met',
  correct: true,
  repairRequested: false,
  llmCalls: 1,
  latencyMs: 100,
  quote: 'q',
  ...over,
});

describe('verifier cases', () => {
  it('loads the gold cases, all pointing at corpus documents and catalogue clauses', () => {
    const cases = loadVerifierCases(undefined, corpus);
    expect(cases).toHaveLength(27);
    expect(cases.filter((c) => c.expected === 'partial').length).toBe(3);
    expect(cases.filter((c) => c.expected === 'missing').length).toBe(13);
  });

  it('rejects unknown documents, clauses and duplicate ids', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qms-verifier-'));
    const file = join(dir, 'cases.json');
    writeFileSync(
      file,
      JSON.stringify({
        cases: [
          {
            id: 'V1',
            document: 'nope.md',
            clause: '7.2',
            expected: 'addressed',
          },
          {
            id: 'V1',
            document: 'PR-QA-08-calibration.md',
            clause: '99.9',
            expected: 'missing',
          },
        ],
      }),
    );
    expect(() => loadVerifierCases(file, corpus)).toThrow(
      /nope\.md is not in the corpus[\s\S]*V1 is used twice[\s\S]*clause 99\.9/,
    );
  });
});

describe('summarizeVerifier', () => {
  it('scores addressed cases as met or partial and gaps as missing', () => {
    expect(isCorrect('addressed', 'partial')).toBe(true);
    expect(isCorrect('addressed', 'needs-review')).toBe(false);
    expect(isCorrect('missing', 'missing')).toBe(true);
    expect(isCorrect('missing', 'met')).toBe(false);
    expect(isCorrect('partial', 'partial')).toBe(true);
    expect(isCorrect('partial', 'met')).toBe(false);
    expect(isCorrect('partial', 'missing')).toBe(false);
  });

  it('computes accuracy, gap precision and recall, and the model-free share', () => {
    const s = summarizeVerifier([
      record({ id: 'A' }),
      record({
        id: 'B',
        expected: 'missing',
        status: 'missing',
        llmCalls: 0,
        latencyMs: 1,
      }),
      record({
        id: 'C',
        expected: 'missing',
        status: 'met',
        correct: false,
        repairRequested: true,
        llmCalls: 2,
      }),
      record({
        id: 'D',
        expected: 'addressed',
        status: 'missing',
        correct: false,
      }),
      record({
        id: 'E',
        status: 'needs-review',
        correct: false,
        repairRequested: true,
        llmCalls: 2,
      }),
    ]);
    expect(s.accuracy.mean).toBeCloseTo(0.4);
    expect(s.gapRecall).toBeCloseTo(0.5);
    expect(s.gapPrecision).toBeCloseTo(0.5);
    expect(s.needsReviewRate).toBeCloseTo(0.2);
    expect(s.repairRate).toBeCloseTo(0.5);
    expect(s.decidedWithoutModel).toBe(1);
    expect(s.modelAccuracy).toBeCloseTo(0.25);
    expect(s.byExpected).toEqual({ addressed: 3, partial: 0, missing: 2 });
    expect(s.partialRecall).toBeNaN();
    expect(s.confusion.missing).toEqual({
      met: 1,
      partial: 0,
      missing: 1,
      'needs-review': 0,
    });
  });

  it('reports latency percentiles over the cases that called the model', () => {
    const s = summarizeVerifier([
      record({ id: 'A', latencyMs: 100 }),
      record({ id: 'B', latencyMs: 200 }),
      record({ id: 'C', latencyMs: 900 }),
      record({ id: 'D', llmCalls: 0, latencyMs: 0 }),
    ]);
    expect(s.latencyMsP50).toBe(200);
    expect(s.latencyMsP95).toBe(900);
    expect(s.latencyMsMax).toBe(900);
  });

  it('scores partial cases strictly', () => {
    const s = summarizeVerifier([
      record({ id: 'P1', expected: 'partial', status: 'partial' }),
      record({ id: 'P2', expected: 'partial', status: 'met', correct: false }),
    ]);
    expect(s.partialRecall).toBeCloseTo(0.5);
    expect(s.partialPrecision).toBeCloseTo(1);
    expect(s.confusion.partial).toEqual({
      met: 1,
      partial: 1,
      missing: 0,
      'needs-review': 0,
    });
    expect(s.byExpected.partial).toBe(2);
  });

  it('returns NaN rates when there is nothing to divide by', () => {
    const s = summarizeVerifier([record({})]);
    expect(s.gapRecall).toBeNaN();
    expect(s.gapPrecision).toBeNaN();
  });
});

describe('runVerifierEval', () => {
  it('runs every case through the verifier with a scripted model', async () => {
    const llm: LLMProvider = {
      name: 'ollama',
      model: 'fake',
      async chat(): Promise<ChatResponse> {
        return {
          content: JSON.stringify({
            status: 'missing',
            passage: null,
            quote: null,
            explanation: 'Not covered.',
          }),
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
    const cases = loadVerifierCases(undefined, corpus).slice(10, 14);
    const lines: string[] = [];
    const { records, summary } = await runVerifierEval(
      llm,
      cases,
      corpus,
      (l) => lines.push(l),
    );
    expect(records.map((r) => r.status)).toEqual([
      'missing',
      'missing',
      'missing',
      'missing',
    ]);
    expect(records.map((r) => r.correct)).toEqual([false, true, true, true]);
    expect(summary.cases).toBe(4);
    expect(lines).toHaveLength(4);
  });
});

describe('verifier report', () => {
  it('renders saved runs with their errors and is empty without runs', () => {
    const run = {
      context: {
        command: 'c',
        commit: 'abc1234',
        dirty: false,
        diffHash: null,
        date: '2026-12-22',
        node: 'v24',
        cpu: 'cpu',
        memoryGb: 32,
        gpu: 'gpu',
      },
      label: 'fake',
      model: 'm',
      think: 'off',
      summary: summarizeVerifier([
        record({}),
        record({ id: 'V2', status: 'missing', correct: false }),
      ]),
      records: [
        record({}),
        record({ id: 'V2', status: 'missing', correct: false }),
      ],
    };
    const md = renderVerifierMarkdown([run]);
    expect(md).toContain('| fake | `m` | 2 | 0.500');
    expect(md).toContain(
      'Errors: V2 (7.2, d.md: missing, expected addressed).',
    );
    expect(
      renderVerifierMarkdown([{ ...run, records: [record({})] }]),
    ).toContain('No errors.');
    expect(loadVerifierRuns(join(tmpdir(), 'qms-missing-dir'))).toEqual([]);
  });
});

describe('injection heuristic on the demo corpus', () => {
  it('flags no passage of the 21 genuine procedures and records', async () => {
    const { containsInstruction, splitPassages } = await import(
      '@kit/quality/verification'
    );
    const passages = corpus.flatMap((d) =>
      splitPassages(d.body).map((p) => ({ doc: d.id, ...p })),
    );
    expect(passages.length).toBeGreaterThan(100);
    expect(
      passages
        .filter((p) => containsInstruction(`${p.heading ?? ''} ${p.text}`))
        .map((p) => `${p.doc} ${p.id}`),
    ).toEqual([]);
  });
});
