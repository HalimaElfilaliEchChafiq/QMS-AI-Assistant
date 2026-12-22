/**
 * -------------------------------------------------------
 * System Prompt Builder
 *
 * Assembles the complete system prompt from:
 *   - Procedural rules (identity, tone, anti-hallucination)
 *   - Document context (RAG chunks)
 *   - Episodic memory (recent messages)
 *   - Semantic memory (user facts)
 *   - Language configuration
 *   - Grounded answer format: labelled passages, [S1] citations,
 *     a fixed abstention message
 * -------------------------------------------------------
 */

import type { SearchResult } from '@kit/ingestion/hybrid-search';

import {
  type EpisodicMemory,
  formatEpisodicBlock,
  formatSemanticBlock,
  type SemanticFact,
} from './memory';
import { buildProceduralRulesBlock } from './procedural-rules';

// ---------------------------------------------------------------------------
// Language modes
// ---------------------------------------------------------------------------

export type LanguageMode =
  | 'english_only'
  | 'source_language'
  | 'french_with_english_citations';

const LANGUAGE_INSTRUCTIONS: Record<LanguageMode, string> = {
  english_only:
    'LANGUAGE RULE: Always respond in English, regardless of the language of the source documents or the user query.',
  source_language:
    'LANGUAGE RULE: Respond in the same language as the source documents being cited. If multiple languages are present, use the language of the primary/most cited source.',
  french_with_english_citations:
    'LANGUAGE RULE: Write your response in French. However, when citing specific passages from source documents that are in English, keep the citations in their original English. Format citations like: « [original English text] » (Source: Document Title).',
};

// ---------------------------------------------------------------------------
// Grounded answer format
// ---------------------------------------------------------------------------

/**
 * The answer shown when the documents do not support one. The route sends it
 * without calling the model when calibrated abstention refuses; the model is
 * told to reply with exactly this text when the passages do not answer.
 */
export const ABSTENTION_MESSAGE =
  'Not found in your QMS documents. Rephrase the question, or ask an administrator if a document you expect should be visible to you.';

const CITATION_INSTRUCTIONS = `## Answer format
- Answer in at most six short sentences or bullet points, most important first.
- End every sentence that states something from the documents with the labels of the passages that support it, for example [S2] or [S1][S3]. Cite only passages that support the sentence.
- When you state a requirement, name the document and the clause number shown in the passage heading.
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
}

function metadataString(metadata: Record<string, unknown>, key: string): string | null {
  const value = metadata[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** `Document title, clause 7.1.5 Monitoring resources, version C`, omitting what is unknown. */
export function passageHeading(source: Pick<SourceForMessage, 'documentTitle' | 'clause' | 'clauseTitle' | 'version'>): string {
  const parts = [source.documentTitle];
  if (source.clause) parts.push(`clause ${source.clause}${source.clauseTitle ? ` ${source.clauseTitle}` : ''}`);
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
      contextBlock: '## Passages\nNo passages were found in the documents this user may read.',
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

  const passages = sources.map((src) => `[${src.label}] ${passageHeading(src)}\n${src.excerpt}\n`);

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

/** Keeps the ranking order while capping passages per document and in total. */
export function selectContext<T extends Pick<SearchResult, 'documentId'>>(
  ranked: readonly T[],
  perDocument: number = MAX_CHUNKS_PER_DOC,
  total: number = MAX_CONTEXT_CHUNKS,
): T[] {
  const perDoc = new Map<string, number>();
  const selected: T[] = [];
  for (const r of ranked) {
    if (selected.length >= total) break;
    const count = perDoc.get(r.documentId) ?? 0;
    if (count < perDocument) {
      selected.push(r);
      perDoc.set(r.documentId, count + 1);
    }
  }
  return selected;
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
export function extractCitations(answer: string, sourceCount: number): Citations {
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

/** True when the answer is the abstention message (whitespace and a trailing period aside). */
export function isAbstention(answer: string): boolean {
  const norm = (t: string) => t.trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase();
  return norm(answer) === norm(ABSTENTION_MESSAGE);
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
  /** Language mode */
  languageMode: LanguageMode;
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
  const {
    searchResults,
    episodicMemory,
    semanticFacts,
    languageMode,
    passedGuard,
  } = input;

  const blocks: string[] = [];

  // 1. Procedural rules (identity, tone, anti-hallucination)
  blocks.push(buildProceduralRulesBlock());

  // 2. Language instruction
  blocks.push(LANGUAGE_INSTRUCTIONS[languageMode]);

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
    blocks.push(`## The passages were judged insufficient for this question\nReply with exactly: ${ABSTENTION_MESSAGE}`);
  }

  return {
    systemPrompt: blocks.join('\n\n'),
    sources,
  };
}
