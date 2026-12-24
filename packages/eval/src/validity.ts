/**
 * Is a saved report still valid at the current commit? A report is valid when
 * none of the files it depends on changed between the commit that produced it
 * and the current tree (CLAUDE.md B.1.6 and the "do not re-run proven work"
 * rule). The files are the transitive imports of the command's entry point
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
 */
export function invalidatingChanges(
  changed: readonly string[],
  dependency: Dependency,
  closure: ReadonlySet<string>,
  read: FileReader,
): string[] {
  return changed.filter((raw) => {
    const file = normalise(raw);
    if (!dependency.includeTests && isTestFile(file)) return false;
    if (closure.has(file)) return true;
    if (
      dependency.extra.some((p) =>
        p.endsWith('/') ? file.startsWith(p) : file === normalise(p),
      )
    )
      return true;
    if (dependency.migrations && file.startsWith(MIGRATIONS_DIR)) {
      const text = read(file);
      return text === undefined || dependency.migrations.test(text);
    }
    return false;
  });
}
