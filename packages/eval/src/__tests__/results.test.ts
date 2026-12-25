import { describe, expect, it } from 'vitest';

import {
  type ResultSpec,
  formatValue,
  renderResults,
  resolveResults,
} from '../results';

const clean = {
  command: 'pnpm eval',
  commit: 'abc1234',
  dirty: false,
  date: '2026-12-22T10:00:00Z',
};
const spec = (over: Partial<ResultSpec> = {}): ResultSpec => ({
  section: 'Retrieval',
  metric: 'Recall@5',
  source: 'reports/eval/run.json',
  path: ['summary', 'recall'],
  format: 'ratio',
  ...over,
});

describe('formatValue', () => {
  it('formats each kind of value', () => {
    expect(formatValue(0.97412, 'ratio')).toBe('0.974');
    expect(formatValue(1234.6, 'ms')).toBe('1,235 ms');
    expect(formatValue(2336, 'mib')).toBe('2,336 MiB');
    expect(formatValue(16061, 'count')).toBe('16,061');
    expect(formatValue(31.75, 'rate')).toBe('31.8');
    expect(formatValue(85.76, 'percent')).toBe('85.8 %');
    expect(formatValue('bge-m3', 'text')).toBe('bge-m3');
  });

  it('rejects missing, non-finite and mistyped values', () => {
    expect(() => formatValue(undefined, 'ratio')).toThrow();
    expect(() => formatValue(Number.NaN, 'ms')).toThrow();
    expect(() => formatValue(1.5, 'count')).toThrow();
    expect(() => formatValue(3, 'text')).toThrow();
  });
});

describe('resolveResults', () => {
  it('reads the value, its interval and the provenance', () => {
    const report = {
      context: clean,
      summary: { recall: 0.9, low: 0.85, high: 0.95 },
    };
    const { rows, problems } = resolveResults(
      [
        spec({
          interval: { low: ['summary', 'low'], high: ['summary', 'high'] },
        }),
      ],
      () => report,
    );
    expect(problems).toEqual([]);
    expect(rows[0]!.value).toBe('0.900 [0.850, 0.950]');
    expect(rows[0]!.provenance.commit).toBe('abc1234');
  });

  it('refuses reports from a modified working tree', () => {
    const { rows, problems } = resolveResults([spec()], () => ({
      context: { ...clean, dirty: true },
      summary: { recall: 0.9 },
    }));
    expect(rows).toEqual([]);
    expect(problems[0]).toMatch(/modified working tree at abc1234/);
  });

  it('refuses missing reports, missing provenance and missing values', () => {
    const reports: Record<string, unknown> = {
      'a.json': { summary: { recall: 0.9 } },
      'b.json': { context: clean, summary: {} },
    };
    const { problems } = resolveResults(
      [
        spec({ source: 'missing.json' }),
        spec({ source: 'a.json' }),
        spec({ source: 'b.json' }),
      ],
      (s) => reports[s],
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/not found/);
    expect(problems[1]).toMatch(/no provenance/);
    expect(problems[2]).toMatch(/expected a number/);
  });

  it('selects array elements by field', () => {
    const report = {
      context: clean,
      results: [
        { label: 'a', r: 0.1 },
        { label: 'b', r: 0.2 },
      ],
    };
    const { rows, problems } = resolveResults(
      [spec({ path: ['results', '[label=b]', 'r'] })],
      () => report,
    );
    expect(problems).toEqual([]);
    expect(rows[0]!.value).toBe('0.200');
    expect(
      resolveResults(
        [spec({ path: ['results', '[label=c]', 'r'] })],
        () => report,
      ).problems,
    ).toHaveLength(1);
  });

  it('reads each report once', () => {
    let reads = 0;
    resolveResults([spec(), spec({ metric: 'other' })], () => {
      reads++;
      return { context: clean, summary: { recall: 1 } };
    });
    expect(reads).toBe(1);
  });
});

describe('renderResults', () => {
  it('groups rows by section with the commit, date and command', () => {
    const { rows } = resolveResults(
      [
        spec(),
        spec({ section: 'Latency', metric: 'p95', path: ['ms'], format: 'ms' }),
      ],
      () => ({
        context: { ...clean, command: 'run | tee' },
        summary: { recall: 0.5 },
        ms: 10,
      }),
    );
    const md = renderResults(rows);
    expect(md).toContain('## Retrieval');
    expect(md).toContain('## Latency');
    expect(md).toContain(
      '| Recall@5 | 0.500 | `reports/eval/run.json` | `abc1234` | 2026-12-22 | yes | not checked | `run \\| tee` |',
    );
  });

  it('prints a section note under its heading only', () => {
    const { rows } = resolveResults(
      [
        spec(),
        spec({ section: 'Latency', metric: 'p95', path: ['ms'], format: 'ms' }),
      ],
      () => ({ context: clean, summary: { recall: 0.5 }, ms: 10 }),
    );
    const md = renderResults(rows, { Latency: 'Runs from two commits.' });
    expect(md).toContain('## Latency\n\nRuns from two commits.\n\n| Metric');
    expect(md).toContain('## Retrieval\n\n| Metric');
  });
});

describe('RESULT_SPECS', () => {
  it('names each number once and reads only saved reports', async () => {
    const { RESULT_SPECS } = await import('../results-specs');
    const keys = RESULT_SPECS.map((s) => `${s.section} / ${s.metric}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of RESULT_SPECS) {
      expect(s.source).toMatch(/^reports\/.+\.json$/);
      expect(s.path.length).toBeGreaterThan(0);
    }
  });

  it('ties retrieval numbers to the reranker code, not to its packaging', async () => {
    const { dependencyFor } = await import('../results-specs');
    const { invalidatingChanges } = await import('../validity');
    const dependency = dependencyFor('reports/eval/retrieval-final.json');
    expect(dependency).toBeDefined();
    const changed = [
      'services/reranker/Dockerfile',
      'services/reranker/README.md',
      'services/reranker/src/reranker/app.py',
      'services/reranker/uv.lock',
    ];
    expect(
      invalidatingChanges(changed, dependency!, new Set(), () => undefined),
    ).toEqual([
      'services/reranker/src/reranker/app.py',
      'services/reranker/uv.lock',
    ]);
  });
});

describe('renderResults validity columns', () => {
  const rows = resolveResults(
    [spec(), spec({ metric: 'MRR', source: 'reports/eval/other.json' })],
    (source) => ({
      context: { ...clean, command: `run ${source}` },
      summary: { recall: 0.9 },
    }),
  ).rows;

  it('marks clean reports and says whether each is still valid', () => {
    const markdown = renderResults(
      rows,
      {},
      new Map([
        ['reports/eval/run.json', []],
        [
          'reports/eval/other.json',
          ['packages/a.ts', 'packages/b.ts', 'packages/c.ts'],
        ],
      ]),
    );
    expect(markdown).toContain('| Clean | Valid now |');
    expect(markdown).toContain('| yes | yes |');
    expect(markdown).toContain(
      '| yes | no: `packages/a.ts`, `packages/b.ts` and 1 more changed |',
    );
  });

  it('says "not checked" when no validity was computed', () => {
    expect(renderResults(rows)).toContain('| yes | not checked |');
  });
});
