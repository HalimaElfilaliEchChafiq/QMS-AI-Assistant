/**
 * docs/RESULTS.md: every number the README, the docs and the demo video quote,
 * each read from a saved report together with the command, commit and date
 * that produced it. A number whose report is missing, has no provenance, or
 * was produced from a modified working tree (dirty) is refused, so the table
 * can only contain reproducible values.
 */

/** Provenance block written by run-context.ts and scripts/provenance.py. */
export interface Provenance {
  command: string;
  commit: string;
  dirty: boolean;
  date: string;
}

export type ValueFormat =
  | 'ratio'
  | 'rate'
  | 'ms'
  | 'mib'
  | 'count'
  | 'percent'
  | 'text';

export interface ResultSpec {
  section: string;
  metric: string;
  /** Report path relative to the repository root. */
  source: string;
  /** Path of the value inside the report, for example ['run', 'summary', 'abstentionAccuracy']. */
  path: Array<string | number>;
  format: ValueFormat;
  /** Optional paths of a 95 % interval around the value. */
  interval?: { low: Array<string | number>; high: Array<string | number> };
}

export interface ResolvedRow {
  spec: ResultSpec;
  value: string;
  provenance: Provenance;
}

/**
 * Per report source, the files changed since its commit that it depends on
 * (validity.ts). Empty means the number still holds at the current tree.
 */
export type Staleness = ReadonlyMap<string, readonly string[]>;

/** How many changed files a "no" cell names before summarising the rest. */
const STALE_FILES_SHOWN = 2;

function validityCell(stale: readonly string[] | undefined): string {
  if (stale === undefined) return 'not checked';
  if (stale.length === 0) return 'yes';
  const shown = stale.slice(0, STALE_FILES_SHOWN).map((f) => `\`${f}\``);
  const more = stale.length - shown.length;
  return `no: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''} changed`;
}

export type ReportReader = (source: string) => unknown;

export class ResultsError extends Error {}

function at(data: unknown, path: Array<string | number>): unknown {
  let node = data;
  for (const key of path) {
    if (node === null || typeof node !== 'object') return undefined;
    // `[field=value]` selects the array element whose field equals value, e.g. `[label=bge-m3]`.
    const select =
      typeof key === 'string' ? /^\[(\w+)=(.+)\]$/.exec(key) : null;
    if (select) {
      if (!Array.isArray(node)) return undefined;
      node = node.find(
        (item: unknown) =>
          item !== null &&
          typeof item === 'object' &&
          (item as Record<string, unknown>)[select[1]!] === select[2],
      );
    } else {
      node = (node as Record<string | number, unknown>)[key];
    }
  }
  return node;
}

function isProvenance(value: unknown): value is Provenance {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.command === 'string' &&
    typeof v.commit === 'string' &&
    typeof v.dirty === 'boolean' &&
    typeof v.date === 'string'
  );
}

export function formatValue(value: unknown, format: ValueFormat): string {
  if (format === 'text') {
    if (typeof value !== 'string' || !value)
      throw new ResultsError(`expected text, got ${JSON.stringify(value)}`);
    return value;
  }
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new ResultsError(`expected a number, got ${JSON.stringify(value)}`);
  switch (format) {
    case 'ratio':
      return value.toFixed(3);
    case 'rate':
      return value.toFixed(1);
    case 'percent':
      return `${value.toFixed(1)} %`;
    case 'ms':
      return `${Math.round(value).toLocaleString('en-US')} ms`;
    case 'mib':
      return `${Math.round(value).toLocaleString('en-US')} MiB`;
    case 'count':
      if (!Number.isInteger(value))
        throw new ResultsError(`expected an integer count, got ${value}`);
      return value.toLocaleString('en-US');
  }
}

/**
 * Resolve every spec. Returns the rows and the problems found; the caller
 * refuses to write the table when there is any problem.
 */
export function resolveResults(
  specs: ResultSpec[],
  read: ReportReader,
): { rows: ResolvedRow[]; problems: string[] } {
  const rows: ResolvedRow[] = [];
  const problems: string[] = [];
  const cache = new Map<string, unknown>();
  for (const spec of specs) {
    const where = `${spec.section} / ${spec.metric} (${spec.source})`;
    if (!cache.has(spec.source)) cache.set(spec.source, read(spec.source));
    const report = cache.get(spec.source);
    if (report === undefined) {
      problems.push(`${where}: report not found`);
      continue;
    }
    const provenance = at(report, ['context']);
    if (!isProvenance(provenance)) {
      problems.push(`${where}: report has no provenance (context)`);
      continue;
    }
    if (provenance.dirty) {
      problems.push(
        `${where}: produced from a modified working tree at ${provenance.commit}; re-run it from a clean commit`,
      );
      continue;
    }
    try {
      let value = formatValue(at(report, spec.path), spec.format);
      if (spec.interval) {
        const low = formatValue(at(report, spec.interval.low), spec.format);
        const high = formatValue(at(report, spec.interval.high), spec.format);
        value = `${value} [${low}, ${high}]`;
      }
      rows.push({ spec, value, provenance });
    } catch (error) {
      problems.push(
        `${where}: ${error instanceof Error ? error.message : String(error)} at ${spec.path.join('.')}`,
      );
    }
  }
  return { rows, problems };
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

/**
 * @param notes optional sentence printed under a section heading, for context a
 *   row cannot carry (for example runs from different commits in one table).
 */
export function renderResults(
  rows: ResolvedRow[],
  notes: Readonly<Record<string, string>> = {},
  staleness?: Staleness,
): string {
  const lines = [
    '# Results',
    '',
    'Every number quoted in the README, the documentation and the demo video, with the report it comes from and the command, commit and date that produced it. Generated by `pnpm --filter @kit/eval results`, which refuses any report produced from a modified working tree. Intervals in brackets are 95 % bootstrap intervals.',
    '',
    'Clean: the report was produced from a commit with no uncommitted change (the generator refuses any other). Valid now: none of the files the command depends on (its imports, data, scripts and the migrations it reads) changed between that commit and the tree that generated this page; a "no" names the changed files.',
    '',
  ];
  const sections = [...new Set(rows.map((r) => r.spec.section))];
  for (const section of sections) {
    lines.push(
      `## ${section}`,
      '',
      ...(notes[section] ? [notes[section], ''] : []),
      '| Metric | Value | Report | Commit | Date | Clean | Valid now | Command |',
      '|---|---|---|---|---|---|---|---|',
    );
    for (const row of rows.filter((r) => r.spec.section === section)) {
      const p = row.provenance;
      lines.push(
        `| ${cell(row.spec.metric)} | ${cell(row.value)} | \`${row.spec.source}\` | \`${p.commit}\` | ${p.date.slice(0, 10)} | ${p.dirty ? 'no' : 'yes'} | ${cell(validityCell(staleness?.get(row.spec.source)))} | \`${cell(p.command)}\` |`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}
