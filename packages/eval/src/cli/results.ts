/**
 * pnpm --filter @kit/eval results [--check]
 *
 * Writes docs/RESULTS.md from the saved reports listed in results-specs.ts.
 * Exits with status 1, without writing, when any report is missing or was
 * produced from a modified working tree. --check compares with the committed
 * file instead of writing it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { renderResults, resolveResults } from '../results';
import { RESULT_SPECS, SECTION_NOTES } from '../results-specs';
import { REPO_ROOT } from '../supabase';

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

const target = join(REPO_ROOT, 'docs', 'RESULTS.md');
const markdown = renderResults(rows, SECTION_NOTES);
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
  process.stdout.write(`Wrote docs/RESULTS.md (${rows.length} numbers).\n`);
}
