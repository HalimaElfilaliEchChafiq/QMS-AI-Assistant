import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { ANSWERS_SECTION, RESULT_SPECS } from '../results-specs';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** The report every spec under ANSWERS_SECTION reads. */
function answersReport(): { subset: string; run: { records: unknown[] } } {
  const sources = new Set(
    RESULT_SPECS.filter((s) => s.section === ANSWERS_SECTION).map(
      (s) => s.source,
    ),
  );
  expect(sources.size).toBe(1);
  const [source] = [...sources];
  return JSON.parse(readFileSync(join(REPO_ROOT, source!), 'utf8')) as {
    subset: string;
    run: { records: unknown[] };
  };
}

describe('result specs', () => {
  it('every spec reads a report that exists', () => {
    for (const spec of RESULT_SPECS)
      expect(existsSync(join(REPO_ROOT, spec.source)), spec.source).toBe(true);
  });

  it('titles the grounded-answer section with the question set the report used', () => {
    const report = answersReport();
    const records = report.run.records.length;
    if (report.subset === 'full') {
      expect(ANSWERS_SECTION).toContain('full gold set');
    } else {
      expect(ANSWERS_SECTION).toContain(
        `${report.subset.toUpperCase()} subset`,
      );
      expect(ANSWERS_SECTION).toContain(`${records} question and user pairs`);
    }
  });
});
