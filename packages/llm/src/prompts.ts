/**
 * -------------------------------------------------------
 * System Prompt Builder
 *
 * Assembles the complete system prompt from:
 *   - Procedural rules (identity, tone, anti-hallucination)
 *   - Document context (RAG chunks)
 *   - Episodic memory (recent messages)
 *   - Semantic memory (user facts)
 *   - The English-only language rule
 *   - Grounded answer format: labelled passages, [S1] citations,
 *     a fixed abstention message
 * -------------------------------------------------------
 */
import type { SearchResult } from '@kit/ingestion/hybrid-search';

import { ABSTENTION_MESSAGE } from './abstention-message';
import {
  type EpisodicMemory,
  type SemanticFact,
  formatEpisodicBlock,
  formatSemanticBlock,
} from './memory';
import { buildProceduralRulesBlock } from './procedural-rules';

export { ABSTENTION_MESSAGE, isAbstention } from './abstention-message';

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

/** Answers are always in English; the corpus and the evaluation set are English. */
export const LANGUAGE_RULE =
  'LANGUAGE RULE: Always respond in English, regardless of the language of the source documents or the user query.';

// ---------------------------------------------------------------------------
// Grounded answer format
// ---------------------------------------------------------------------------

const CITATION_INSTRUCTIONS = `## Answer format
- Start with one sentence that answers the question directly. Then give at most four bullet points with the supporting requirements, most important first. No bullet may repeat the opening sentence or another bullet.
- End every sentence that states something from the documents with the labels of the passages that support it, for example [S2] or [S1][S3]. Cite only passages that support the sentence.
- When you state a requirement, name the document and the clause number shown in the passage heading.
- When the question asks what "our" procedure or plant requires, base the opening sentence and the bullets on the specific procedure or work instruction for the topic (a PR- or WI- document), not on the quality manual or a summary of the standard. Include its acceptance criteria and limits when the passages give them. If you add what the standard requires, put it in its own last bullet that cites the standard summary.
- Write in British English (analyse, utilise, behaviour).
- Do not add a bullet that only names the documents or clauses a passage refers to; every bullet states a requirement.
- Use only the passages below. Do not add requirements from general knowledge or from the standards themselves.
- If the passages do not answer the question, reply with exactly this sentence and nothing else:
${ABSTENTION_MESSAGE}`;

// ---------------------------------------------------------------------------
// Context formatter
// ---------------------------------------------------------------------------

export interface SourceForMessage {
  /** Citation label used in the answer, `S1` for the first passage. */
  label: string;
  documentId: string;
  documentTitle: string;
  criticality: string;
  excerpt: string;
  similarity: number;
  chunkIndex: number;
  docType: string | null;
  version: string | null;
  /** Clause number and title of the passage, when the chunker found one. */
  clause: string | null;
  clauseTitle: string | null;
  /** Next periodic review date of the document (YYYY-MM-DD), added by the chat route. */
  reviewDue?: string | null;
}

function metadataString(
  metadata: Record<string, unknown>,
  key: string,
): string | null {
  const value = metadata[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** `Document title, clause 7.1.5 Monitoring resources, version C`, omitting what is unknown. */
export function passageHeading(
  source: Pick<
    SourceForMessage,
    'documentTitle' | 'clause' | 'clauseTitle' | 'version'
  >,
): string {
  const parts = [source.documentTitle];
  if (source.clause)
    parts.push(
      `clause ${source.clause}${source.clauseTitle ? ` ${source.clauseTitle}` : ''}`,
    );
  if (source.version) parts.push(`version ${source.version}`);
  return parts.join(', ');
}

/**
 * Format search results as labelled passages for the system prompt.
 */
export function formatContextBlock(results: SearchResult[]): {
  contextBlock: string;
  sources: SourceForMessage[];
} {
  if (results.length === 0) {
    return {
      contextBlock:
        '## Passages\nNo passages were found in the documents this user may read.',
      sources: [],
    };
  }

  const sources: SourceForMessage[] = results.map((r, i) => ({
    label: `S${i + 1}`,
    documentId: r.documentId,
    documentTitle: r.document.title,
    criticality: r.document.criticality,
    excerpt: r.content,
    similarity: r.similarity,
    chunkIndex: r.chunkIndex,
    docType: r.document.docType,
    version: r.document.version,
    clause: metadataString(r.metadata, 'clause'),
    clauseTitle: metadataString(r.metadata, 'clauseTitle'),
  }));

  const passages = sources.map(
    (src) => `[${src.label}] ${passageHeading(src)}\n${src.excerpt}\n`,
  );

  return {
    contextBlock: ['## Passages', ...passages].join('\n'),
    sources,
  };
}

// ---------------------------------------------------------------------------
// Context selection
// ---------------------------------------------------------------------------

/** Passages per document in the prompt, so one long document cannot crowd out the others. */
export const MAX_CHUNKS_PER_DOC = 3;
/** Passages in the prompt. */
export const MAX_CONTEXT_CHUNKS = 12;

/**
 * Passages from the company procedure a question asks about ("what does our
 * procedure require for ..."): its scope, method and acceptance criteria are
 * usually separate sections, and three would leave the criteria out.
 */
export const MAX_FOCUS_CHUNKS = 6;
/** Top-ranked results in which that procedure must appear. */
const FOCUS_WINDOW = 3;
const OWN_PROCEDURE =
  /\bour\s+(?:[\w-]+\s+){0,2}?(?:procedures?|work\s+instructions?)\b/i;
/** What the focus rule reads from a search result. */
export interface FocusCandidate {
  documentId: string;
  document: { title: string };
}

/** Procedure and work-instruction codes ("PR-QA-07", "WI-ASM-021"). */
const PROCEDURE_TITLE = /^(?:PR|WI)-/;

/**
 * The procedure a question asks about: the first PR- or WI- document among the
 * top results, when the question asks what "our procedure" requires.
 */
export function focusDocument(
  question: string,
  ranked: readonly FocusCandidate[],
): string | null {
  if (!OWN_PROCEDURE.test(question)) return null;
  return (
    ranked
      .slice(0, FOCUS_WINDOW)
      .find((r) => PROCEDURE_TITLE.test(r.document.title))?.documentId ?? null
  );
}

/**
 * Keeps the ranking order while capping passages per document and in total;
 * the `focus` document may give up to MAX_FOCUS_CHUNKS.
 */
export function selectContext<T extends Pick<SearchResult, 'documentId'>>(
  ranked: readonly T[],
  perDocument: number = MAX_CHUNKS_PER_DOC,
  total: number = MAX_CONTEXT_CHUNKS,
  focus: string | null = null,
): T[] {
  const perDoc = new Map<string, number>();
  const selected: T[] = [];
  for (const r of ranked) {
    if (selected.length >= total) break;
    const count = perDoc.get(r.documentId) ?? 0;
    const cap = r.documentId === focus ? MAX_FOCUS_CHUNKS : perDocument;
    if (count < cap) {
      selected.push(r);
      perDoc.set(r.documentId, count + 1);
    }
  }
  return selected;
}

/** The context passages for a question: selectContext with the question's procedure in focus. */
export function contextFor<T extends FocusCandidate>(
  question: string,
  ranked: readonly T[],
): T[] {
  return selectContext(
    ranked,
    MAX_CHUNKS_PER_DOC,
    MAX_CONTEXT_CHUNKS,
    focusDocument(question, ranked),
  );
}

// ---------------------------------------------------------------------------
// Citation parsing
// ---------------------------------------------------------------------------

export interface Citations {
  /** Zero-based indexes of cited sources, in order of first citation, without duplicates. */
  cited: number[];
  /** Labels that name no provided source (for example [S9] with five sources). */
  invalid: string[];
}

const CITATION_PATTERN = /\[S(\d{1,3})\]/g;

/** Reads `[S1]`-style citation labels from an answer. */
export function extractCitations(
  answer: string,
  sourceCount: number,
): Citations {
  const cited: number[] = [];
  const invalid: string[] = [];
  for (const match of answer.matchAll(CITATION_PATTERN)) {
    const n = Number(match[1]);
    if (n >= 1 && n <= sourceCount) {
      if (!cited.includes(n - 1)) cited.push(n - 1);
    } else if (!invalid.includes(match[0])) {
      invalid.push(match[0]);
    }
  }
  return { cited, invalid };
}

// ---------------------------------------------------------------------------
// Main prompt builder
// ---------------------------------------------------------------------------

export interface PromptBuilderInput {
  /** User's current question */
  userQuery: string;
  /** Search results from hybrid search */
  searchResults: SearchResult[];
  /** Episodic memory (recent messages) */
  episodicMemory: EpisodicMemory;
  /** Semantic memory (user facts) */
  semanticFacts: SemanticFact[];
  /** Whether results passed the hallucination guard */
  passedGuard: boolean;
}

export interface BuiltPrompt {
  systemPrompt: string;
  sources: SourceForMessage[];
}

/**
 * Build the complete system prompt for the LLM.
 */
export function buildSystemPrompt(input: PromptBuilderInput): BuiltPrompt {
  const { searchResults, episodicMemory, semanticFacts, passedGuard } = input;

  const blocks: string[] = [];

  // 1. Procedural rules (identity, tone, anti-hallucination)
  blocks.push(buildProceduralRulesBlock());

  // 2. Language instruction
  blocks.push(LANGUAGE_RULE);

  // 3. Grounded answer format with passage citations
  blocks.push(CITATION_INSTRUCTIONS);

  // 4. Semantic memory (user facts)
  const semanticBlock = formatSemanticBlock(semanticFacts);
  if (semanticBlock) {
    blocks.push(semanticBlock);
  }

  // 5. Episodic memory (recent conversation)
  const episodicBlock = formatEpisodicBlock(episodicMemory);
  if (episodicBlock) {
    blocks.push(episodicBlock);
  }

  // 6. Document context
  const { contextBlock, sources } = formatContextBlock(searchResults);
  blocks.push(contextBlock);

  // 7. Calibrated abstention refused: the route answers ABSTENTION_MESSAGE
  // itself; this block keeps the prompt safe if it is used anyway.
  if (!passedGuard) {
    blocks.push(
      `## The passages were judged insufficient for this question\nReply with exactly: ${ABSTENTION_MESSAGE}`,
    );
  }

  return {
    systemPrompt: blocks.join('\n\n'),
    sources,
  };
}
