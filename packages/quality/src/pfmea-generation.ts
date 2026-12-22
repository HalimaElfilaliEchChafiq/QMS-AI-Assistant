/**
 * PFMEA generation with a language model: one request constrained by the
 * draft JSON schema, Zod validation with deterministic repairs, and at most
 * one repair request that shows the model its parse error or validation
 * issues. Action Priority is always computed here from the AP table; any
 * value the model returns is ignored. Shared by the API route and the model
 * bake-off so both measure the same code path.
 */
import {
  type ChatMessage,
  type LLMProvider,
  parseJsonAnswer,
} from '@kit/llm/providers';

import { type ApTable, DEFAULT_AP_TABLE } from './action-priority';
import {
  PFMEA_DRAFT_JSON_SCHEMA,
  type PfmeaValidationResult,
  validatePfmeaRows,
} from './pfmea';

export const PFMEA_SYSTEM_PROMPT = `You are a process quality engineer preparing a PFMEA following the AIAG-VDA seven-step approach.
For each known defect, describe one or more failure chains: process step, process function, failure mode,
failure effect, failure cause, current prevention control, current detection control, and integer ratings
from 1 to 10 for severity, occurrence and detection.
Use the reference excerpts only as background on the organisation's processes; do not invent document names.
Do not compute Action Priority or RPN; they are computed by the application.
Answer with JSON that matches the provided schema.`;

/** Output budget: enough for about three failure chains per defect in JSON. */
export const TOKENS_PER_DEFECT = 900;
export const MIN_OUTPUT_TOKENS = 2_000;
/** Issues shown to the model when it is asked to repair its answer. */
export const MAX_REPAIR_ISSUES = 10;
/** Characters of the first answer echoed back in the repair request. */
const MAX_ECHOED_ANSWER = 20_000;

export interface PfmeaRequest {
  process: string;
  product: string;
  defects: Array<{ description: string; severity?: string }>;
  /** Reference excerpts the user may read, already formatted. */
  referenceContext: string;
}

export interface PfmeaGeneration {
  result: PfmeaValidationResult;
  /** A repair request was sent because the first answer was not fully valid. */
  repairRequested: boolean;
  /** The first answer parsed as JSON. */
  firstAnswerParsed: boolean;
  /** Rows in the first answer, valid or not; with firstPassValidRate it weights first-pass validity across runs. */
  firstAnswerRows: number;
}

export function pfmeaMessages(request: PfmeaRequest): ChatMessage[] {
  const defectList = request.defects
    .map(
      (d, i) =>
        `${i + 1}. ${d.description}${d.severity ? ` (reported severity: ${d.severity})` : ''}`,
    )
    .join('\n');
  return [
    { role: 'system', content: PFMEA_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Process: ${request.process}\nProduct: ${request.product}\n\nKnown defects:\n${defectList}\n\nReference excerpts:\n${request.referenceContext || '(none found)'}`,
    },
  ];
}

function rowsOf(draft: unknown): unknown[] {
  return draft &&
    typeof draft === 'object' &&
    Array.isArray((draft as { rows?: unknown }).rows)
    ? (draft as { rows: unknown[] }).rows
    : [];
}

/** The repair request text for a parse error, an empty answer or invalid rows. */
export function repairInstructions(
  parseError: string | null,
  result: PfmeaValidationResult,
): string {
  const problems = parseError
    ? `Your answer was not valid JSON (${parseError}).`
    : result.rows.length === 0 && result.invalid.length === 0
      ? 'Your answer contained no rows.'
      : result.invalid
          .flatMap((row) => row.issues)
          .slice(0, MAX_REPAIR_ISSUES)
          .map(
            (issue) =>
              `row ${issue.index + 1}, ${issue.path}: ${issue.message}`,
          )
          .join('\n');
  return `Fix these problems and answer again with the complete JSON object:\n${problems}`;
}

export async function generatePfmeaRows(
  llm: LLMProvider,
  request: PfmeaRequest,
  apTable: ApTable = DEFAULT_AP_TABLE,
): Promise<PfmeaGeneration> {
  const maxTokens = Math.max(
    MIN_OUTPUT_TOKENS,
    request.defects.length * TOKENS_PER_DEFECT,
  );
  const ask = async (messages: ChatMessage[]) => {
    const answer = await llm.chat(messages, {
      jsonSchema: PFMEA_DRAFT_JSON_SCHEMA,
      maxTokens,
    });
    try {
      return {
        content: answer.content,
        rows: rowsOf(parseJsonAnswer(answer.content)),
        parseError: null as string | null,
      };
    } catch (error) {
      return {
        content: answer.content,
        rows: [] as unknown[],
        parseError: error instanceof Error ? error.message : 'invalid JSON',
      };
    }
  };

  const messages = pfmeaMessages(request);
  const first = await ask(messages);
  const firstResult = validatePfmeaRows(first.rows, apTable);
  const firstAnswerParsed = first.parseError === null;
  const firstAnswerRows = first.rows.length;
  if (
    firstAnswerParsed &&
    firstResult.invalid.length === 0 &&
    firstResult.rows.length > 0
  ) {
    return {
      result: firstResult,
      repairRequested: false,
      firstAnswerParsed,
      firstAnswerRows,
    };
  }

  const second = await ask([
    ...messages,
    { role: 'assistant', content: first.content.slice(0, MAX_ECHOED_ANSWER) },
    {
      role: 'user',
      content: repairInstructions(first.parseError, firstResult),
    },
  ]);
  const secondResult = validatePfmeaRows(second.rows, apTable);
  // Keep whichever attempt produced more valid rows; first-pass validity stays measurable.
  const best =
    secondResult.rows.length >= firstResult.rows.length
      ? secondResult
      : firstResult;
  return {
    result: { ...best, firstPassValidRate: firstResult.firstPassValidRate },
    repairRequested: true,
    firstAnswerParsed,
    firstAnswerRows,
  };
}
