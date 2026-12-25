import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { loadAnswerRuns, renderAnswerMarkdown } from '../answer-report';
import { loadGoldSet } from '../gold';
import { loadSavedRuns, renderMarkdown } from '../report';
import { MODES } from '../retrieval';
import { runContext } from '../run-context';
import { CI_SUBSET_STRIDE, SMOKE_SUBSET_SIZE, subsetIds } from '../subset';

// Bootstrap intervals over every saved answer run take several seconds when the machine is busy.
const RENDER_ALL_RUNS_TIMEOUT_MS = 60_000;

const saved = loadSavedRuns();
const answers = loadAnswerRuns();

describe('retrieval report', () => {
  it('loads the committed runs in date order', () => {
    expect(saved.length).toBeGreaterThan(0);
    const dates = saved.map((r) => r.context.date);
    expect([...dates].sort()).toEqual(dates);
  });

  it('renders one summary row per mode of every run, and a section per run', () => {
    const md = renderMarkdown(saved);
    const rows = saved.reduce((n, r) => n + Object.keys(r.run.modes).length, 0);
    const summary = md.split('## Runs')[0]!;
    const modeRow = new RegExp(`^\\| \\S.* \\| (${MODES.join('|')}) \\|`);
    expect(summary.split('\n').filter((l) => modeRow.test(l))).toHaveLength(
      rows,
    );
    for (const { run } of saved) expect(md).toContain(`### ${run.label}`);
    expect(md).not.toMatch(/NaN|undefined/);
  });

  it('returns no runs for a missing or unrelated folder', () => {
    expect(loadSavedRuns(join(tmpdir(), 'qms-eval-missing-folder'))).toEqual(
      [],
    );
    const dir = mkdtempSync(join(tmpdir(), 'qms-eval-'));
    writeFileSync(join(dir, 'notes.json'), '{}');
    expect(loadSavedRuns(dir)).toEqual([]);
    expect(loadAnswerRuns(dir)).toEqual([]);
  });
});

describe('answer report', () => {
  it(
    'renders every answer run with intervals and provenance',
    () => {
      expect(answers.length).toBeGreaterThan(0);
      const md = renderAnswerMarkdown(answers);
      for (const { run, context } of answers) {
        expect(md).toContain(`### ${run.label}`);
        expect(md).toContain(context.commit);
      }
      expect(md).toMatch(/\d\.\d{3} \[\d\.\d{2}, \d\.\d{2}\]/);
      expect(md).not.toMatch(/undefined/);
    },
    RENDER_ALL_RUNS_TIMEOUT_MS,
  );

  it('marks runs without PFMEA results and without VRAM data', () => {
    const [first] = answers;
    const stripped = {
      ...first!,
      vramMb: null,
      subset: 'ci',
      run: { ...first!.run, pfmea: undefined },
    };
    const md = renderAnswerMarkdown([stripped]);
    expect(md).toContain('(ci)');
    expect(md).toContain('| n/a | not run |');
    expect(md).toContain('- PFMEA: not run');
  });
});

describe('subsetIds', () => {
  const gold = loadGoldSet();

  it('returns undefined for the full set and rejects unknown subsets', () => {
    expect(subsetIds(gold, undefined)).toBeUndefined();
    expect(() => subsetIds(gold, 'half')).toThrow(/only "ci" or "smoke"/);
  });

  it('keeps every unanswerable question and every fourth question', () => {
    const ids = subsetIds(gold, 'ci')!;
    gold.questions.forEach((q, i) => {
      if (q.kind === 'unanswerable' || i % CI_SUBSET_STRIDE === 0)
        expect(ids.has(q.id)).toBe(true);
      else expect(ids.has(q.id)).toBe(false);
    });
  });

  it('takes the first questions of the CI subset as the smoke subset', () => {
    const ci = [...subsetIds(gold, 'ci')!];
    expect([...subsetIds(gold, 'smoke')!]).toEqual(
      ci.slice(0, SMOKE_SUBSET_SIZE),
    );
  });
});

describe('runContext', () => {
  it('records the command, a commit and the machine', () => {
    const c = runContext('pnpm eval');
    expect(c.command).toBe('pnpm eval');
    expect(c.commit).toMatch(/^([0-9a-f]{7,}|unknown)$/);
    expect(Number.isNaN(Date.parse(c.date))).toBe(false);
    expect(c.memoryGb).toBeGreaterThan(0);
    expect(c.node).toBe(process.version);
    expect(c.gpu.length).toBeGreaterThan(0);
  });
});
