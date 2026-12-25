/**
 * pnpm --filter @kit/eval results [--check]
 *
 * Writes docs/RESULTS.md from the saved reports listed in results-specs.ts.
 * Exits with status 1, without writing, when any report is missing or was
 * produced from a modified working tree. --check compares with the committed
 * file instead of writing it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { renderResults, resolveResults } from '../results';
import {
  EQUIVALENCE_CHECKS,
  RESULT_SPECS,
  SECTION_NOTES,
  dependencyFor,
} from '../results-specs';
import { REPO_ROOT } from '../supabase';
import {
  type FileReader,
  type WorkspacePackage,
  importClosure,
  invalidatingChanges,
  validityBase,
} from '../validity';

const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values } = parseArgs({
  args: argv,
  options: { check: { type: 'boolean', default: false } },
});

const read = (source: string): unknown => {
  const file = join(REPO_ROOT, source);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as unknown)
    : undefined;
};

const { rows, problems } = resolveResults(RESULT_SPECS, read);
if (problems.length) {
  process.stderr.write(
    `docs/RESULTS.md not written; ${problems.length} problem(s):\n${problems.map((p) => `- ${p}`).join('\n')}\n`,
  );
  process.exit(1);
}

const readRepoFile: FileReader = (repoPath) => {
  const file = join(REPO_ROOT, repoPath);
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

const packages: Record<string, WorkspacePackage> = {};
for (const dir of readdirSync(join(REPO_ROOT, 'packages'))) {
  const manifest = readRepoFile(`packages/${dir}/package.json`);
  if (!manifest) continue;
  const { name, exports } = JSON.parse(manifest) as {
    name?: string;
    exports?: Record<string, string>;
  };
  if (name && exports && typeof exports === 'object')
    packages[name] = { dir: `packages/${dir}`, exports };
}

const git = (...args: string[]): string[] =>
  execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

// Files changed since a commit: committed, uncommitted and untracked.
const untracked = git('ls-files', '--others', '--exclude-standard');
const isAncestor = (ancestor: string, descendant: string): boolean => {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
};
const changedSince = new Map<string, string[]>();
const staleness = new Map<string, string[]>();
const unmapped: string[] = [];
// File contents at a report's commit, shared by reports of the same commit.
const blobs = new Map<string, string | undefined>();
for (const source of new Set(rows.map((r) => r.spec.source))) {
  const dependency = dependencyFor(source);
  if (!dependency) {
    unmapped.push(source);
    continue;
  }
  const commit = validityBase(
    source,
    rows.find((r) => r.spec.source === source)!.provenance.commit,
    EQUIVALENCE_CHECKS,
    isAncestor,
  );
  if (!changedSince.has(commit))
    changedSince.set(commit, [
      ...git('diff', '--name-only', commit),
      ...untracked,
    ]);
  const closure = importClosure(dependency.entries, packages, readRepoFile);
  const readAtCommit: FileReader = (repoPath) => {
    const key = `${commit}:${repoPath}`;
    if (!blobs.has(key)) {
      let text: string | undefined;
      try {
        text = execFileSync('git', ['show', key], {
          cwd: REPO_ROOT,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch {
        text = undefined;
      }
      blobs.set(key, text);
    }
    return blobs.get(key);
  };
  staleness.set(
    source,
    invalidatingChanges(
      changedSince.get(commit)!,
      dependency,
      closure,
      readRepoFile,
      readAtCommit,
    ),
  );
}
if (unmapped.length) {
  process.stderr.write(
    `docs/RESULTS.md not written; no dependency rule in results-specs.ts for:\n${unmapped.map((s) => `- ${s}`).join('\n')}\n`,
  );
  process.exit(1);
}

const target = join(REPO_ROOT, 'docs', 'RESULTS.md');
const markdown = renderResults(rows, SECTION_NOTES, staleness);
const staleCount = [...staleness.values()].filter((s) => s.length).length;
if (values.check) {
  const current = existsSync(target)
    ? readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
    : '';
  if (current !== markdown) {
    process.stderr.write(
      'docs/RESULTS.md is out of date; run pnpm --filter @kit/eval results.\n',
    );
    process.exit(1);
  }
  process.stdout.write(
    `docs/RESULTS.md is up to date (${rows.length} numbers).\n`,
  );
} else {
  writeFileSync(target, markdown);
  process.stdout.write(
    `Wrote docs/RESULTS.md (${rows.length} numbers; ${staleCount} of ${staleness.size} reports no longer valid).\n`,
  );
}
