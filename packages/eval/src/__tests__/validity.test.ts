import { describe, expect, it } from 'vitest';

import {
  type Dependency,
  type FileReader,
  importClosure,
  importSpecifiers,
  invalidatingChanges,
  resolveSpecifier,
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
      invalidatingChanges(
        changed,
        { entries: [], extra: [] },
        closure,
        read,
      ),
    ).toEqual([]);
  });

  it('ignores test files unless the report is about the tests', () => {
    const changed = [
      'services/reranker/__tests__/app.test.ts',
      'services/reranker/x.spec.ts',
    ];
    expect(invalidatingChanges(changed, dependency, closure, read)).toEqual(
      [],
    );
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
