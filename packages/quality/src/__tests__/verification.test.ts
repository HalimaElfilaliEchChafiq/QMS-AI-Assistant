import { describe, expect, it } from 'vitest';

import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider } from '@kit/llm/providers';

import { findRequirement } from '../requirements';
import {
  MAX_PASSAGE_CHARS,
  VERDICT_JSON_SCHEMA,
  normalizeForQuote,
  rankPassages,
  splitPassages,
  verdictProblems,
  verifyDocument,
  verifyRequirement,
} from '../verification';

function scripted(...answers: string[]) {
  const calls: Array<{ messages: ChatMessage[]; options?: ChatOptions }> = [];
  const llm: LLMProvider = {
    name: 'ollama',
    model: 'fake',
    async chat(messages, options): Promise<ChatResponse> {
      calls.push({ messages, options });
      const content = answers.shift();
      if (content === undefined) throw new Error('unexpected call');
      return { content, model: 'fake', provider: 'ollama', inputTokens: null, outputTokens: null, latencyMs: 1 };
    },
    chatStream() {
      throw new Error('not used');
    },
  };
  return { llm, calls };
}

const PROCEDURE = `# QP-07 Measurement system analysis

## 1 Purpose
This procedure defines how Atlas Components analyses the variation of its measurement systems.

## 4 Method
A gauge R&R study is performed for every gauge listed in a control plan before the gauge is released for production.
The study uses ten parts, three appraisers and three trials.

## 5 Acceptance criteria
A measurement system is accepted when %GRR is below 10 %. Between 10 % and 30 % the quality manager may accept it with a documented justification.

## 6 Calibration
Gauges are calibrated every twelve months by an accredited laboratory.`;

const msa = findRequirement('7.1.5.1.1')!;
const verdict = (v: Record<string, unknown>) => JSON.stringify({ status: 'met', passage: 'P2', quote: null, explanation: 'Covered.', ...v });

describe('splitPassages', () => {
  const passages = splitPassages(PROCEDURE);

  it('keeps headings with their passages and numbers passages in order', () => {
    expect(passages.map((p) => p.id)).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(passages.map((p) => p.heading)).toEqual(['1 Purpose', '4 Method', '5 Acceptance criteria', '6 Calibration']);
    expect(passages[1]!.text).toMatch(/^A gauge R&R study .* three trials\.$/);
  });

  it('never exceeds the size limit and loses no words', () => {
    const long = `## 2 Scope\n${'The scope sentence covers a production area. '.repeat(60)}\n\n${'x'.repeat(2500)}`;
    const split = splitPassages(long);
    expect(split.every((p) => p.text.length <= MAX_PASSAGE_CHARS)).toBe(true);
    expect(split.map((p) => p.text).join(' ').replace(/\s+/g, '')).toBe(long.replace('## 2 Scope', '').replace(/\s+/g, ''));
  });

  it('handles text without headings, CRLF and empty input', () => {
    expect(splitPassages('First paragraph.\r\n\r\nSecond paragraph.')).toEqual([{ id: 'P1', heading: null, text: 'First paragraph. Second paragraph.' }]);
    expect(splitPassages('')).toEqual([]);
    expect(splitPassages('## Only a heading')).toEqual([]);
  });
});

describe('rankPassages', () => {
  it('puts the passages about the requirement first', () => {
    const ranked = rankPassages(msa, splitPassages(PROCEDURE)).map((p) => p.id);
    expect(ranked.slice(0, 2).sort()).toEqual(['P2', 'P3']);
    expect(rankPassages(msa, splitPassages(PROCEDURE), 1)).toHaveLength(1);
  });

  it('returns nothing when no passage shares vocabulary', () => {
    expect(rankPassages(msa, [{ id: 'P1', heading: null, text: 'Canteen opening hours are posted at the entrance.' }])).toEqual([]);
  });
});

describe('verdictProblems', () => {
  const candidates = splitPassages(PROCEDURE);

  it('accepts a missing verdict and a verbatim quote, ignoring case, quotes and spacing', () => {
    expect(verdictProblems({ status: 'missing', passage: null, quote: null, explanation: 'x' }, candidates)).toEqual([]);
    expect(verdictProblems({ status: 'met', passage: 'P3', quote: 'a measurement   system is accepted when %GRR is below 10 %', explanation: 'x' }, candidates)).toEqual([]);
    expect(normalizeForQuote('\u201CA\u201D \u2014 b\u2019s')).toBe('"a" - b\'s');
  });

  it('rejects unknown passages, short quotes and invented quotes', () => {
    expect(verdictProblems({ status: 'met', passage: 'P9', quote: 'whatever text here', explanation: 'x' }, candidates)[0]).toMatch(/must be one of P1, P2/);
    expect(verdictProblems({ status: 'partial', passage: 'P2', quote: 'gauge', explanation: 'x' }, candidates)[0]).toMatch(/at least 12 characters/);
    expect(verdictProblems({ status: 'met', passage: 'P2', quote: 'Every gauge is studied twice a year.', explanation: 'x' }, candidates)[0]).toMatch(/does not appear word for word in P2/);
  });
});

describe('verifyRequirement', () => {
  const passages = splitPassages(PROCEDURE);

  it('returns a verified verdict with its passage, heading and quote', async () => {
    const { llm, calls } = scripted(verdict({ quote: 'A gauge R&R study is performed for every gauge listed in a control plan' }));
    const { finding, llmCalls } = await verifyRequirement(llm, msa, passages);
    expect(finding).toMatchObject({ clause: '7.1.5.1.1', status: 'met', passageId: 'P2', heading: '4 Method', repairRequested: false });
    expect(llmCalls).toBe(1);
    expect(calls[0]!.options).toMatchObject({ jsonSchema: VERDICT_JSON_SCHEMA, temperature: 0 });
    expect(calls[0]!.messages[1]!.content).toContain('[P2] (4 Method)');
  });

  it('sends an invented quote back once and accepts the repaired answer', async () => {
    const { llm, calls } = scripted(verdict({ quote: 'All gauges get an MSA every year.' }), verdict({ status: 'partial', passage: 'P3', quote: 'A measurement system is accepted when %GRR is below 10 %.' }));
    const { finding, llmCalls } = await verifyRequirement(llm, msa, passages);
    expect(finding).toMatchObject({ status: 'partial', passageId: 'P3', repairRequested: true });
    expect(llmCalls).toBe(2);
    expect(calls[1]!.messages.at(-1)!.content).toMatch(/does not appear word for word/);
  });

  it('reports needs-review when the evidence still cannot be verified', async () => {
    const { llm } = scripted('not json', verdict({ quote: 'invented sentence about gauges' }));
    const { finding } = await verifyRequirement(llm, msa, passages);
    expect(finding).toMatchObject({ status: 'needs-review', passageId: null, quote: null, repairRequested: true });
    expect(finding.explanation).toMatch(/could not be verified/);
  });

  it('repairs answers that break the verdict schema', async () => {
    const { llm, calls } = scripted(JSON.stringify({ status: 'compliant' }), verdict({ status: 'missing', passage: null, explanation: 'No MSA criteria.' }));
    const { finding } = await verifyRequirement(llm, msa, passages);
    expect(finding).toMatchObject({ status: 'missing', passageId: null, quote: null, explanation: 'No MSA criteria.' });
    expect(calls[1]!.messages.at(-1)!.content).toMatch(/status/);
  });

  it('drops the passage and quote of a missing verdict', async () => {
    const { llm } = scripted(verdict({ status: 'missing', passage: 'P2', quote: 'something' }));
    const { finding } = await verifyRequirement(llm, msa, passages);
    expect(finding).toMatchObject({ status: 'missing', passageId: null, quote: null });
  });

  it('reports missing without calling the model when no passage is related', async () => {
    const { llm, calls } = scripted();
    const { finding, llmCalls } = await verifyRequirement(llm, msa, [{ id: 'P1', heading: null, text: 'Canteen opening hours.' }]);
    expect(finding).toMatchObject({ status: 'missing', candidates: [] });
    expect(llmCalls).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('verifyDocument', () => {
  it('checks every requirement and counts the statuses', async () => {
    const calibration = findRequirement('7.1.5')!;
    const complaints = findRequirement('9.1.2')!;
    const { llm } = scripted(
      verdict({ quote: 'A gauge R&R study is performed for every gauge listed in a control plan' }),
      verdict({ status: 'partial', passage: 'P4', quote: 'Gauges are calibrated every twelve months by an accredited laboratory.' }),
    );
    const result = await verifyDocument(llm, PROCEDURE, [msa, calibration, complaints]);
    expect(result.passages).toBe(4);
    expect(result.findings.map((f) => [f.clause, f.status])).toEqual([
      ['7.1.5.1.1', 'met'],
      ['7.1.5', 'partial'],
      ['9.1.2', 'missing'],
    ]);
    expect(result.summary).toEqual({ met: 1, partial: 1, missing: 1, 'needs-review': 0 });
    expect(result.llmCalls).toBe(2);
  });
});
