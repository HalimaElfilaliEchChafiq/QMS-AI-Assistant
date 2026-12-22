import { describe, expect, it } from 'vitest';

import { IGNORED_PATHSPECS, runContext, workingTreeFingerprint } from '../run-context';

type Runner = (args: readonly string[]) => string | null;

function fakeGit(answers: { diff?: string | null; untracked?: string | null; blobs?: Record<string, string | null> }): { run: Runner; calls: string[][] } {
  const calls: string[][] = [];
  const run: Runner = (args) => {
    calls.push([...args]);
    if (args[0] === 'diff') return answers.diff === undefined ? '' : answers.diff;
    if (args[0] === 'ls-files') return answers.untracked === undefined ? '' : answers.untracked;
    if (args[0] === 'hash-object') return answers.blobs?.[args[2] ?? ''] ?? null;
    return null;
  };
  return { run, calls };
}

describe('workingTreeFingerprint', () => {
  it('is empty for a clean tree', () => {
    expect(workingTreeFingerprint(fakeGit({}).run)).toBe('');
  });

  it('passes the pathspecs as separate arguments, never through a shell', () => {
    const { run, calls } = fakeGit({});
    workingTreeFingerprint(run);
    expect(calls[0]).toEqual(['diff', 'HEAD', '--', ...IGNORED_PATHSPECS]);
    expect(calls[0]?.some((a) => a.includes("'"))).toBe(false);
    expect(IGNORED_PATHSPECS).toContain(':(exclude)reports');
  });

  it('counts an untracked file, such as a new migration, as a change', () => {
    const { run } = fakeGit({ untracked: 'supabase/migrations/new.sql\0', blobs: { 'supabase/migrations/new.sql': 'abc123' } });
    expect(workingTreeFingerprint(run)).toBe('untracked supabase/migrations/new.sql abc123');
  });

  it('changes when an untracked file changes content', () => {
    const a = workingTreeFingerprint(fakeGit({ untracked: 'x.sql\0', blobs: { 'x.sql': 'aaa' } }).run);
    const b = workingTreeFingerprint(fakeGit({ untracked: 'x.sql\0', blobs: { 'x.sql': 'bbb' } }).run);
    expect(a).not.toBe(b);
  });

  it('combines the tracked diff and untracked files in a stable order', () => {
    const fp = workingTreeFingerprint(fakeGit({ diff: 'diff --git a/x', untracked: 'b.ts\0a.ts\0', blobs: { 'a.ts': '1', 'b.ts': '2' } }).run);
    expect(fp).toBe('diff --git a/x\nuntracked a.ts 1\nuntracked b.ts 2');
  });

  it('returns null when git fails, so the run is not reported as clean', () => {
    expect(workingTreeFingerprint(fakeGit({ diff: null }).run)).toBeNull();
    expect(workingTreeFingerprint(fakeGit({ untracked: null }).run)).toBeNull();
    expect(workingTreeFingerprint(fakeGit({ untracked: 'x\0', blobs: {} }).run)).toBeNull();
  });
});

describe('runContext', () => {
  it('records a commit hash and a consistent dirty flag for this repository', () => {
    const context = runContext('test');
    expect(context.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(context.dirty).toBe(context.diffHash !== null);
  });
});
