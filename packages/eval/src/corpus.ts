/**
 * Loader for the fictional Atlas Components demo corpus: one markdown file
 * per controlled document, with a small front-matter block of `key: value`
 * lines between `---` fences.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const CRITICALITY_ORDER = ['low', 'medium', 'high'] as const;
export type Criticality = (typeof CRITICALITY_ORDER)[number];

export const CORPUS_DIR = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../corpus',
);

const frontMatterSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  doc_type: z.string().min(1),
  criticality: z.enum(CRITICALITY_ORDER),
  version: z.string().min(1),
  effective: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  owner: z.string().min(1),
  site: z.string().min(1),
});

export type CorpusFrontMatter = z.infer<typeof frontMatterSchema>;

export interface CorpusDocument extends CorpusFrontMatter {
  fileName: string;
  body: string;
}

export class CorpusError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorpusError';
  }
}

const FENCE = '---';

/** Parses one corpus file. Throws CorpusError with the file name on malformed input. */
export function parseCorpusDocument(
  fileName: string,
  raw: string,
): CorpusDocument {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== FENCE)
    throw new CorpusError(`${fileName}: missing front matter`);
  const end = lines.indexOf(FENCE, 1);
  if (end < 0) throw new CorpusError(`${fileName}: front matter is not closed`);

  const fields: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const match = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
    if (!match)
      throw new CorpusError(
        `${fileName}: cannot parse front-matter line "${line}"`,
      );
    fields[match[1]!] = match[2]!.replace(/^"(.*)"$/, '$1');
  }
  const parsed = frontMatterSchema.safeParse(fields);
  if (!parsed.success) {
    throw new CorpusError(
      `${fileName}: invalid front matter (${parsed.error.issues.map((i) => i.path.join('.')).join(', ')})`,
    );
  }
  const body = lines
    .slice(end + 1)
    .join('\n')
    .trim();
  if (!body) throw new CorpusError(`${fileName}: empty body`);
  return { ...parsed.data, fileName, body };
}

/** Loads every `.md` file of the corpus folder, sorted by file name; ids must be unique. */
export function loadCorpus(dir: string = CORPUS_DIR): CorpusDocument[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort();
  if (files.length === 0)
    throw new CorpusError(`No corpus documents found in ${dir}`);
  const docs = files.map((f) =>
    parseCorpusDocument(f, readFileSync(join(dir, f), 'utf8')),
  );
  const seen = new Set<string>();
  for (const d of docs) {
    if (seen.has(d.id)) throw new CorpusError(`Duplicate document id ${d.id}`);
    seen.add(d.id);
  }
  return docs;
}

/** True when a user with `clearance` may read a document of `criticality`. */
export function canRead(
  clearance: Criticality,
  criticality: Criticality,
): boolean {
  return (
    CRITICALITY_ORDER.indexOf(criticality) <=
    CRITICALITY_ORDER.indexOf(clearance)
  );
}
