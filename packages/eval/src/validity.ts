import ts from 'typescript';

/**
 * Is a saved report still valid at the current commit? A report is valid when
 * none of the files it depends on changed between the commit that produced it
 * and the current tree. The files are the transitive imports of the command's entry point
 * (TypeScript and JSON, across the workspace packages), plus extra paths
 * (data folders, Python scripts, services) and the database migrations that
 * define what the command reads.
 */

export interface Dependency {
  /** Repository-relative entry files; TypeScript entries are followed through their imports. */
  entries: string[];
  /** Repository-relative files or folders (a trailing slash marks a folder). */
  extra: string[];
  /** Migrations count only when their text matches; omit to ignore migrations. */
  migrations?: RegExp;
  /** Count changes to test files too (for reports about the tests themselves). */
  includeTests?: boolean;
}

/** Workspace package name to its export map (`./x` to `./src/x.ts`), and its folder. */
export interface WorkspacePackage {
  dir: string;
  exports: Readonly<Record<string, string>>;
}

export type FileReader = (repoPath: string) => string | undefined;

const MIGRATIONS_DIR = 'supabase/migrations/';

/**
 * Files that only record provenance (command, commit, date, hardware and the
 * clean-tree fingerprint) for a report. They compute no measured value, and a
 * saved report already holds the provenance recorded when it ran, so a later
 * edit to them cannot change that report. Their own correctness is covered by
 * their unit tests, not by this check.
 */
export const PROVENANCE_ONLY: readonly string[] = [
  'packages/eval/src/run-context.ts',
];

const SCRIPT_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const PRINTER = ts.createPrinter({ removeComments: true });

/**
 * A script reprinted from its syntax tree: no comments, uniform layout.
 * Undefined when the source does not parse: error recovery drops tokens,
 * so two different broken files could print the same.
 */
function printedCode(path: string, source: string): string | undefined {
  const kind = /x$/.test(path)
    ? ts.ScriptKind.TSX
    : /\.[cm]?js$/.test(path)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const file = ts.createSourceFile(
    path,
    source.replace(/\r\n/g, '\n'),
    ts.ScriptTarget.Latest,
    false,
    kind,
  );
  const { parseDiagnostics } = file as unknown as {
    parseDiagnostics?: readonly ts.Diagnostic[];
  };
  if (!parseDiagnostics || parseDiagnostics.length > 0) return undefined;
  return PRINTER.printFile(file);
}

/**
 * True when two versions of a file differ only in comments or whitespace, so
 * the change cannot alter what a command computes. Only script files are
 * compared this way; any other file must be byte-identical.
 */
export function sameCode(
  path: string,
  before: string | undefined,
  after: string | undefined,
): boolean {
  if (before === undefined || after === undefined) return before === after;
  if (before === after) return true;
  if (!SCRIPT_FILE.test(path)) return false;
  const printedBefore = printedCode(path, before);
  return (
    printedBefore !== undefined && printedBefore === printedCode(path, after)
  );
}

const IMPORT_PATTERN =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm;

/** Import specifiers of a TypeScript source, static and dynamic. */
export function importSpecifiers(source: string): string[] {
  return [...source.matchAll(IMPORT_PATTERN)].map((m) => m[1]!);
}

function normalise(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

const CANDIDATE_SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolveFile(base: string, read: FileReader): string | undefined {
  for (const suffix of CANDIDATE_SUFFIXES) {
    const path = normalise(base + suffix);
    if (read(path) !== undefined) return path;
  }
  return undefined;
}

/**
 * Resolves one specifier from `fromFile`: relative paths and workspace
 * packages (`@kit/llm/providers`). Node built-ins and third-party packages
 * return undefined (their versions are pinned by the lockfile).
 */
export function resolveSpecifier(
  specifier: string,
  fromFile: string,
  packages: Readonly<Record<string, WorkspacePackage>>,
  read: FileReader,
): string | undefined {
  if (specifier.startsWith('.'))
    return resolveFile(`${dirname(fromFile)}/${specifier}`, read);
  for (const [name, pkg] of Object.entries(packages)) {
    if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
    const target = pkg.exports[`.${specifier.slice(name.length)}`];
    if (!target) return undefined;
    return resolveFile(`${pkg.dir}/${target}`, read);
  }
  return undefined;
}

/** Every repository file reachable from the entries through imports, entries included. */
export function importClosure(
  entries: readonly string[],
  packages: Readonly<Record<string, WorkspacePackage>>,
  read: FileReader,
): Set<string> {
  const seen = new Set<string>();
  const queue = entries.map(normalise);
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    const source = read(file);
    if (source === undefined) continue;
    seen.add(file);
    if (!/\.(ts|tsx|mts|cts)$/.test(file)) continue;
    for (const specifier of importSpecifiers(source)) {
      const resolved = resolveSpecifier(specifier, file, packages, read);
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return seen;
}

/** Test files never change what a command computes. */
function isTestFile(path: string): boolean {
  return /(^|\/)__tests__\/|\.test\.tsx?$|\.spec\.tsx?$/.test(path);
}

/**
 * The changed files that invalidate a report: in the import closure, under an
 * extra path, or a migration whose text matches the dependency's pattern.
 * A deleted migration (no text) always counts when migrations matter.
 * Provenance-only files never count. With `readBefore` (the file at the
 * report's commit), a script changed only in comments or whitespace does
 * not count either.
 */
export function invalidatingChanges(
  changed: readonly string[],
  dependency: Dependency,
  closure: ReadonlySet<string>,
  read: FileReader,
  readBefore?: FileReader,
): string[] {
  return changed.filter((raw) => {
    const file = normalise(raw);
    if (!dependency.includeTests && isTestFile(file)) return false;
    if (PROVENANCE_ONLY.includes(file)) return false;
    if (
      closure.has(file) ||
      dependency.extra.some((p) =>
        p.endsWith('/') ? file.startsWith(p) : file === normalise(p),
      )
    )
      return !(readBefore && sameCode(file, readBefore(file), read(file)));
    if (dependency.migrations && file.startsWith(MIGRATIONS_DIR)) {
      const text = read(file);
      return text === undefined || dependency.migrations.test(text);
    }
    return false;
  });
}

/**
 * A smoke evaluation, run at `commit`, that reproduced the saved numbers of
 * the reports matching `source` after a change that touched their code
 * without changing what they measure (a rename, a reworded comment or text).
 * `evidence` is the comparison report.
 */
export interface EquivalenceCheck {
  source: RegExp;
  commit: string;
  evidence: string;
}

/**
 * The commit from which a report's dependencies must be unchanged: the last
 * equivalence check for the report made after the report itself, or else the
 * report's own commit.
 */
export function validityBase(
  source: string,
  reportCommit: string,
  checks: readonly EquivalenceCheck[],
  isAncestor: (ancestor: string, descendant: string) => boolean,
): string {
  let base = reportCommit;
  for (const check of checks) {
    if (check.source.test(source) && isAncestor(base, check.commit))
      base = check.commit;
  }
  return base;
}
