/**
 * Clause-aware chunking for standards, procedures and work instructions.
 *
 * A QMS document is organised by numbered clauses ("4.2 Acceptance criteria",
 * "8.5.1.1 Control plan"). Each chunk holds one clause (or one part of a long
 * clause) and carries:
 *  - metadata: clause number, clause title, the heading path from the top
 *    level down, and the standard clauses the text refers to;
 *  - a breadcrumb first line ("Doc title > 4 Method > 4.2 Acceptance
 *    criteria") so that a chunk retrieved on its own still says where it
 *    comes from, for the embedder, BM25 and the citation shown to the user.
 *
 * Headings are detected in markdown ("## 4.2 Title") and in plain text
 * extracted from PDF/DOCX ("4.2 Title" alone on a line). Tables (markdown
 * pipe tables) are never split. Text before the first heading becomes a
 * preamble chunk without a clause number.
 */
import { type Chunk, splitIntoSentences } from './chunking';

export interface ClauseChunkOptions {
  /** Document title used as the first breadcrumb element. */
  title?: string;
  /** Target body size in characters before a clause is split (default 1200). */
  targetSize?: number;
}

export interface ClauseMetadata {
  clause: string | null;
  clauseTitle: string | null;
  /** Headings from the top level down to this clause, e.g. ["4 Method", "4.2 Acceptance criteria"]. */
  path: string[];
  /** Part number when a long clause is split (1-based), else 1. */
  part: number;
  parts: number;
  /** Clause numbers of external standards cited in the text ("IATF 16949 clause 7.1.5.1.1"). */
  referencedClauses: string[];
  [key: string]: unknown;
}

export const DEFAULT_CLAUSE_TARGET_SIZE = 1200;
/** A line longer than this is body text, not a heading. */
const MAX_HEADING_LENGTH = 100;
const BREADCRUMB_SEPARATOR = ' > ';

const MARKDOWN_HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;
/** "4", "4.2", "8.5.1.1" (optionally followed by a dot), then a capitalised title. */
const NUMBERED_TITLE = /^(\d{1,2}(?:\.\d{1,2}){0,5})\.?\s+([A-Z][^\n]*)$/;
const STANDARD_REFERENCE =
  /\b(?:ISO\s*9001|IATF\s*16949|ISO\s*14001|ISO\s*45001)(?::\d{4})?\s*(?:clause|section|§)?\s*(\d{1,2}(?:\.\d{1,2}){1,5})/gi;

export interface Heading {
  number: string | null;
  title: string;
  /** Depth: number of components of the clause number, or the markdown level for unnumbered headings. */
  depth: number;
}

/** Recognises a heading line; returns null for body text. */
export function parseHeading(line: string): Heading | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > MAX_HEADING_LENGTH) return null;

  const md = MARKDOWN_HEADING.exec(trimmed);
  const text = md ? md[1]!.trim() : trimmed;
  const numbered = NUMBERED_TITLE.exec(text);
  if (numbered) {
    const title = numbered[2]!.trim();
    // Plain-text lines that end like a sentence are body text ("4 parts are measured.").
    if (!md && /[.;:,]$/.test(title)) return null;
    return {
      number: numbered[1]!,
      title,
      depth: numbered[1]!.split('.').length,
    };
  }
  if (md)
    return {
      number: null,
      title: text,
      depth: /^#+/.exec(trimmed)?.[0].length ?? 1,
    };
  return null;
}

/** Standard clause numbers cited in a text, deduplicated, in order of appearance. */
export function referencedClauses(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(STANDARD_REFERENCE))
    if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

interface Section {
  heading: Heading | null;
  path: string[];
  lines: string[];
}

function headingLabel(h: Heading): string {
  return h.number ? `${h.number} ${h.title}` : h.title;
}

/** Splits the text into sections at headings and records each section's heading path. */
export function splitIntoSections(text: string): Section[] {
  const sections: Section[] = [];
  const stack: Heading[] = [];
  let current: Section = { heading: null, path: [], lines: [] };

  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = line.trim().startsWith('|') ? null : parseHeading(line);
    if (!heading) {
      current.lines.push(line);
      continue;
    }
    sections.push(current);
    // A heading closes every open heading at the same or a deeper level.
    while (stack.length && stack[stack.length - 1]!.depth >= heading.depth)
      stack.pop();
    stack.push(heading);
    current = { heading, path: stack.map(headingLabel), lines: [] };
  }
  sections.push(current);
  return sections;
}

/** Groups lines into blocks: paragraphs separated by blank lines, and whole tables. */
function blocks(lines: string[]): string[] {
  const out: string[] = [];
  let buffer: string[] = [];
  let bufferIsTable = false;
  const flush = () => {
    const text = buffer.join('\n').trim();
    if (text) out.push(text);
    buffer = [];
  };
  for (const line of lines) {
    const isTable = line.trim().startsWith('|');
    if (!line.trim()) {
      flush();
      continue;
    }
    if (buffer.length && isTable !== bufferIsTable) flush();
    bufferIsTable = isTable;
    buffer.push(line);
  }
  flush();
  return out;
}

/** Packs blocks into bodies of about targetSize; a table or an over-long paragraph is split only at sentences (tables never). */
function packBlocks(parts: string[], targetSize: number): string[] {
  const out: string[] = [];
  let current = '';
  const push = (piece: string) => {
    if (current && current.length + piece.length + 2 > targetSize) {
      out.push(current);
      current = piece;
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  };
  for (const part of parts) {
    const isTable = part.startsWith('|');
    if (isTable || part.length <= targetSize) {
      push(part);
      continue;
    }
    for (const sentence of splitIntoSentences(part)) push(sentence);
  }
  if (current) out.push(current);
  return out;
}

/** Chunks a document by clause. Every chunk starts with its breadcrumb line. */
export function chunkByClause(
  text: string,
  options: ClauseChunkOptions = {},
): Chunk[] {
  const targetSize = options.targetSize ?? DEFAULT_CLAUSE_TARGET_SIZE;
  const title = options.title?.trim();
  const chunks: Chunk[] = [];

  for (const section of splitIntoSections(text)) {
    const bodies = packBlocks(blocks(section.lines), targetSize);
    if (bodies.length === 0) continue; // heading with no own text (its children carry it in their path)

    // The top-level document heading duplicates the title; keep it out of the breadcrumb.
    const path =
      title && section.path[0] && title.includes(section.path[0])
        ? section.path.slice(1)
        : section.path;
    const crumb = [title, ...path].filter(Boolean).join(BREADCRUMB_SEPARATOR);
    const allText = bodies.join('\n');
    bodies.forEach((body, i) => {
      const metadata: ClauseMetadata = {
        clause: section.heading?.number ?? null,
        clauseTitle: section.heading?.title ?? null,
        path,
        part: i + 1,
        parts: bodies.length,
        referencedClauses: referencedClauses(allText),
      };
      chunks.push({
        content: crumb ? `${crumb}\n\n${body}` : body,
        index: chunks.length,
        metadata,
      });
    });
  }
  return chunks;
}
