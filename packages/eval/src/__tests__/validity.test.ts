import { describe, expect, it } from 'vitest';

import {
  type Dependency,
  type FileReader,
  PROVENANCE_ONLY,
  importClosure,
  importSpecifiers,
  invalidatingChanges,
  resolveSpecifier,
  sameCode,
  validityBase,
} from '../validity';

const files: Record<string, string> = {
  'packages/eval/src/cli/run.ts': [
    "import { parseArgs } from 'node:util';",
    "import { gold } from '../gold';",
    "import type { Provider } from '@kit/llm/providers';",
    "const lazy = await import('../lazy');",
  ].join('\n'),
  'packages/eval/src/gold.ts': "import data from '../gold/questions.json';",
  'packages/eval/gold/questions.json': '[]',
  'packages/eval/src/lazy.ts': "import './side-effect';",
  'packages/eval/src/side-effect.ts': '',
  'packages/eval/src/unused.ts': '',
  'packages/llm/src/providers.ts': "export { x } from './prompts';",
  'packages/llm/src/prompts.ts': "import zod from 'zod';",
  'packages/eval/src/folder/index.ts': '',
  'supabase/migrations/001_search.sql':
    'create or replace function public.search_chunks_hybrid()',
  'supabase/migrations/002_actions.sql': 'alter table public.actions add x int',
};
const read: FileReader = (path) => files[path];
const packages = {
  '@kit/llm': {
    dir: 'packages/llm',
    exports: { './providers': './src/providers.ts' },
  },
};

describe('importSpecifiers', () => {
  it('finds static, type-only, dynamic, side-effect and require imports', () => {
    const source = [
      "import a from './a';",
      "import type { B } from './b';",
      "export { c } from './c';",
      "const d = await import('./d');",
      "import './e';",
      "const f = require('./f');",
    ].join('\n');
    expect(importSpecifiers(source)).toEqual([
      './a',
      './b',
      './c',
      './d',
      './e',
      './f',
    ]);
  });
});

describe('resolveSpecifier', () => {
  it('resolves relative paths with and without an extension, and folders', () => {
    const from = 'packages/eval/src/cli/run.ts';
    expect(resolveSpecifier('../gold', from, packages, read)).toBe(
      'packages/eval/src/gold.ts',
    );
    expect(resolveSpecifier('../folder', from, packages, read)).toBe(
      'packages/eval/src/folder/index.ts',
    );
    expect(
      resolveSpecifier('../../gold/questions.json', from, packages, read),
    ).toBe('packages/eval/gold/questions.json');
  });

  it('resolves workspace packages through their export map only', () => {
    const from = 'packages/eval/src/cli/run.ts';
    expect(resolveSpecifier('@kit/llm/providers', from, packages, read)).toBe(
      'packages/llm/src/providers.ts',
    );
    expect(
      resolveSpecifier('@kit/llm/not-exported', from, packages, read),
    ).toBeUndefined();
    expect(resolveSpecifier('zod', from, packages, read)).toBeUndefined();
    expect(resolveSpecifier('node:util', from, packages, read)).toBeUndefined();
  });

  it('does not take a package whose name only starts with another', () => {
    expect(
      resolveSpecifier('@kit/llm-extra/providers', 'a.ts', packages, read),
    ).toBeUndefined();
  });
});

describe('importClosure', () => {
  it('follows imports across files and packages, JSON included', () => {
    const closure = importClosure(
      ['packages/eval/src/cli/run.ts'],
      packages,
      read,
    );
    expect([...closure].sort()).toEqual([
      'packages/eval/gold/questions.json',
      'packages/eval/src/cli/run.ts',
      'packages/eval/src/gold.ts',
      'packages/eval/src/lazy.ts',
      'packages/eval/src/side-effect.ts',
      'packages/llm/src/prompts.ts',
      'packages/llm/src/providers.ts',
    ]);
  });

  it('keeps non-TypeScript entries without parsing them, and skips missing ones', () => {
    const closure = importClosure(
      ['packages/eval/gold/questions.json', 'scripts/missing.py'],
      packages,
      read,
    );
    expect([...closure]).toEqual(['packages/eval/gold/questions.json']);
  });
});

describe('invalidatingChanges', () => {
  const closure = importClosure(
    ['packages/eval/src/cli/run.ts'],
    packages,
    read,
  );
  const dependency: Dependency = {
    entries: [],
    extra: ['services/reranker/', 'scripts/bench.py'],
    migrations: /search_chunks/,
  };

  it('keeps changes in the closure, under extra paths and matching migrations', () => {
    const changed = [
      'packages/llm/src/prompts.ts',
      'packages/eval/src/unused.ts',
      'services/reranker/app.py',
      'scripts/bench.py',
      'scripts/bench.py.bak',
      'supabase/migrations/001_search.sql',
      'supabase/migrations/002_actions.sql',
      'apps/web/app/page.tsx',
    ];
    expect(invalidatingChanges(changed, dependency, closure, read)).toEqual([
      'packages/llm/src/prompts.ts',
      'services/reranker/app.py',
      'scripts/bench.py',
      'supabase/migrations/001_search.sql',
    ]);
  });

  it('counts a deleted migration, and ignores migrations when none matter', () => {
    const changed = ['supabase/migrations/003_deleted.sql'];
    expect(invalidatingChanges(changed, dependency, closure, read)).toEqual(
      changed,
    );
    expect(
      invalidatingChanges(changed, { entries: [], extra: [] }, closure, read),
    ).toEqual([]);
  });

  it('ignores test files unless the report is about the tests', () => {
    const changed = [
      'services/reranker/__tests__/app.test.ts',
      'services/reranker/x.spec.ts',
    ];
    expect(invalidatingChanges(changed, dependency, closure, read)).toEqual([]);
    expect(
      invalidatingChanges(
        changed,
        { ...dependency, includeTests: true },
        closure,
        read,
      ),
    ).toEqual(changed);
  });
});

describe('sameCode', () => {
  const before = [
    '/** Rank by score (see ADR 0006). */',
    'export const k = 60; // fusion constant',
    "const s = 'a // not a comment';",
  ].join('\n');

  it('ignores comment and whitespace edits in scripts', () => {
    const after = [
      '/** Rank by score. */',
      'export const k  =  60;',
      "const s = 'a // not a comment';",
    ].join('\n');
    expect(sameCode('packages/x/src/rank.ts', before, after)).toBe(true);
  });

  it('counts a change of code, including inside strings', () => {
    expect(
      sameCode('packages/x/src/rank.ts', before, before.replace('60', '61')),
    ).toBe(false);
    expect(
      sameCode(
        'packages/x/src/rank.ts',
        before,
        before.replace('not a comment', 'not a remark'),
      ),
    ).toBe(false);
  });

  it('reads template literals in context', () => {
    const code = (note: string) =>
      ['const a = `x ${1} y`;', `/** ${note} */`, 'const b = `p ${a} q`;'].join(
        '\n',
      );
    expect(sameCode('a.ts', code('old note'), code('new note'))).toBe(true);
  });

  it('compares JSX without treating markup as comments', () => {
    expect(
      sameCode(
        'a/b.tsx',
        'const x = <p>{/* note */}a</p>;',
        'const x = <p>{}a</p>;',
      ),
    ).toBe(true);
    expect(
      sameCode('a/b.tsx', 'const x = <p>a</p>;', 'const x = <p>b</p>;'),
    ).toBe(false);
  });

  it('treats a file that does not parse as changed', () => {
    expect(sameCode('a.ts', 'const a = 1;', 'const a = 1; )))')).toBe(false);
    expect(sameCode('a.ts', 'const a = (;', 'const a = (; // x')).toBe(false);
  });

  it('counts a directive change and ignores line endings', () => {
    expect(sameCode('a.tsx', "'use client';\nexport {};", 'export {};')).toBe(
      false,
    );
    expect(
      sameCode('a.ts', 'const t = `a\nb`;\n', 'const t = `a\r\nb`;\r\n'),
    ).toBe(true);
  });

  it('requires other files to be identical', () => {
    expect(sameCode('scripts/bench.py', '# a\nx = 1', '# b\nx = 1')).toBe(
      false,
    );
    expect(sameCode('gold/q.json', '[]', '[]')).toBe(true);
  });

  it('treats an added or deleted file as a change', () => {
    expect(sameCode('a.ts', undefined, 'x')).toBe(false);
    expect(sameCode('a.ts', 'x', undefined)).toBe(false);
    expect(sameCode('a.ts', undefined, undefined)).toBe(true);
  });
});

describe('invalidatingChanges with the previous contents', () => {
  const dependency: Dependency = { entries: [], extra: ['packages/'] };
  const now: Record<string, string> = {
    'packages/a.ts': 'export const a = 1; // new note',
    'packages/b.ts': 'export const b = 2;',
    'packages/eval/src/run-context.ts': 'export const c = 3;',
  };
  const then: Record<string, string> = {
    'packages/a.ts': 'export const a = 1;',
    'packages/b.ts': 'export const b = 1;',
    'packages/eval/src/run-context.ts': 'export const c = 0;',
  };

  it('drops comment-only edits and provenance-only files', () => {
    expect(
      invalidatingChanges(
        Object.keys(now),
        dependency,
        new Set(),
        (p) => now[p],
        (p) => then[p],
      ),
    ).toEqual(['packages/b.ts']);
  });

  it('compares previous contents only for files the report depends on', () => {
    const asked: string[] = [];
    invalidatingChanges(
      ['packages/a.ts', 'docs/x.md'],
      dependency,
      new Set(),
      (p) => now[p],
      (p) => {
        asked.push(p);
        return then[p];
      },
    );
    expect(asked).toEqual(['packages/a.ts']);
  });

  it('keeps every changed script when no previous contents are given', () => {
    expect(
      invalidatingChanges(
        Object.keys(now),
        dependency,
        new Set(),
        (p) => now[p],
      ),
    ).toEqual(['packages/a.ts', 'packages/b.ts']);
  });
});

describe('PROVENANCE_ONLY', () => {
  it('lists modules that export no measuring code', async () => {
    const runContext = await import('../run-context');
    expect(Object.keys(runContext).sort()).toEqual([
      'IGNORED_PATHSPECS',
      'runContext',
      'workingTreeFingerprint',
    ]);
    expect(PROVENANCE_ONLY).toEqual(['packages/eval/src/run-context.ts']);
  });
});

describe('validityBase', () => {
  // Commits in history order: a, b, c.
  const order = ['a', 'b', 'c'];
  const isAncestor = (x: string, y: string) =>
    order.indexOf(x) <= order.indexOf(y);
  const check = (commit: string) => ({
    source: /^reports\/eval\/answers-.+\.json$/,
    commit,
    evidence: 'reports/eval/smoke/equivalence.json',
  });

  it('starts from the report commit without a matching check', () => {
    expect(
      validityBase('reports/eval/leakage.json', 'a', [check('c')], isAncestor),
    ).toBe('a');
  });

  it('starts from a later equivalence check of the report', () => {
    expect(
      validityBase(
        'reports/eval/answers-x.json',
        'a',
        [check('b')],
        isAncestor,
      ),
    ).toBe('b');
  });

  it('ignores a check older than the report', () => {
    expect(
      validityBase(
        'reports/eval/answers-x.json',
        'c',
        [check('b')],
        isAncestor,
      ),
    ).toBe('c');
  });
});
