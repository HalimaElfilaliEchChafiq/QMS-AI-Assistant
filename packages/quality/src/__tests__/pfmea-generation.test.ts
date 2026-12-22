import { describe, expect, it } from 'vitest';

import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  LLMProvider,
} from '@kit/llm/providers';

import { PFMEA_DRAFT_JSON_SCHEMA, validatePfmeaRows } from '../pfmea';
import {
  MIN_OUTPUT_TOKENS,
  TOKENS_PER_DEFECT,
  generatePfmeaRows,
  pfmeaMessages,
  repairInstructions,
} from '../pfmea-generation';

const valid = {
  processStep: 'OP20 Press-fit bearing',
  processFunction: 'Press bearing to depth 12.0 +/- 0.1 mm',
  failureMode: 'Bearing pressed short of depth',
  failureEffect: 'Axial play at end of line; noise complaint at customer',
  failureCause: 'Press stroke stop worn',
  preventionControl: 'Weekly stop-block wear check',
  detectionControl: '100 % force-displacement monitoring',
  severity: 7,
  occurrence: 4,
  detection: 3,
};

const request = {
  process: 'Bearing press-fit',
  product: 'Water pump housing',
  defects: [
    { description: 'Bearing not fully seated', severity: 'customer noise' },
  ],
  referenceContext: '[1] WI-OP20 Press-fit\nCheck press force curve.',
};

/** Answers with the scripted contents in order and records every call. */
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

describe('pfmeaMessages', () => {
  it('lists the defects with reported severity and the reference context', () => {
    const [system, user] = pfmeaMessages(request);
    expect(system!.content).toMatch(/Do not compute Action Priority/);
    expect(user!.content).toContain(
      '1. Bearing not fully seated (reported severity: customer noise)',
    );
    expect(user!.content).toContain('WI-OP20 Press-fit');
  });

  it('says when no reference excerpt was found', () => {
    expect(
      pfmeaMessages({ ...request, referenceContext: '' })[1]!.content,
    ).toContain('(none found)');
  });
});

describe('generatePfmeaRows', () => {
  it('returns valid rows from one schema-constrained request, with AP computed', async () => {
    const { llm, calls } = scripted(
      JSON.stringify({ rows: [{ ...valid, actionPriority: 'L' }] }),
    );
    const out = await generatePfmeaRows(llm, request);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.options).toEqual({
      jsonSchema: PFMEA_DRAFT_JSON_SCHEMA,
      maxTokens: MIN_OUTPUT_TOKENS,
    });
    expect(out).toMatchObject({
      repairRequested: false,
      firstAnswerParsed: true,
      firstAnswerRows: 1,
    });
    expect(out.result.rows[0]!.actionPriority).toBe('M');
  });

  it('scales the output budget with the number of defects', async () => {
    const { llm, calls } = scripted(JSON.stringify({ rows: [valid] }));
    const defects = Array.from({ length: 5 }, (_, i) => ({
      description: `defect ${i}`,
    }));
    await generatePfmeaRows(llm, { ...request, defects });
    expect(calls[0]!.options?.maxTokens).toBe(5 * TOKENS_PER_DEFECT);
  });

  it('asks once more with the parse error when the answer is not JSON', async () => {
    const { llm, calls } = scripted(
      'Here is your PFMEA: {rows',
      JSON.stringify({ rows: [valid] }),
    );
    const out = await generatePfmeaRows(llm, request);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.messages.at(-2)).toEqual({
      role: 'assistant',
      content: 'Here is your PFMEA: {rows',
    });
    expect(calls[1]!.messages.at(-1)!.content).toMatch(/not valid JSON/);
    expect(out).toMatchObject({
      repairRequested: true,
      firstAnswerParsed: false,
      firstAnswerRows: 0,
    });
    expect(out.result.rows).toHaveLength(1);
    expect(out.result.firstPassValidRate).toBe(0);
  });

  it('lists the validation issues in the repair request and keeps the better attempt', async () => {
    const bad = { ...valid, severity: 11 };
    const { llm, calls } = scripted(
      JSON.stringify({ rows: [valid, bad] }),
      JSON.stringify({ rows: [] }),
    );
    const out = await generatePfmeaRows(llm, request);
    expect(calls[1]!.messages.at(-1)!.content).toMatch(/row 2, severity/);
    // The repair answer had no rows, so the first attempt's valid row is kept.
    expect(out.result.rows).toHaveLength(1);
    expect(out.result.invalid).toHaveLength(1);
    expect(out.result.firstPassValidRate).toBe(0.5);
    expect(out.firstAnswerRows).toBe(2);
  });
});

describe('repairInstructions', () => {
  it('reports invalid rows even when none of them validated', () => {
    const result = validatePfmeaRows([{ ...valid, occurrence: 0 }]);
    expect(result.rows).toHaveLength(0);
    expect(repairInstructions(null, result)).toMatch(/row 1, occurrence/);
  });

  it('says the answer had no rows only when it had none at all', () => {
    expect(repairInstructions(null, validatePfmeaRows([]))).toMatch(
      /contained no rows/,
    );
  });
});
