/** Provenance recorded with every report (rule B.1.6): command, commit, date, hardware. */
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpus, totalmem } from 'node:os';

import {
  type EmbeddingDevice,
  embeddingDeviceFromEnv,
} from '@kit/ingestion/embeddings';

import { REPO_ROOT } from './supabase';

export interface RunContext {
  command: string;
  commit: string;
  /**
   * True when the working tree differs from the commit: modified tracked files
   * or untracked, non-ignored files (generated reports, local CLI state and the
   * agent brief excluded). Also true when git could not be asked.
   */
  dirty: boolean;
  /** SHA-256 (first 12 hex) of the diff and untracked files, so runs on the same uncommitted code can be matched; null when clean, 'unknown' when git failed. */
  diffHash: string | null;
  date: string;
  node: string;
  cpu: string;
  memoryGb: number;
  gpu: string;
  /** EMBEDDING_DEVICE the run's embedding calls used (cpu or gpu); absent in runs saved before it was recorded. */
  embeddingDevice?: EmbeddingDevice;
}

/**
 * Runs git without a shell: on Windows execSync goes through cmd.exe, which
 * keeps single quotes, so quoted pathspecs reached git verbatim and failed.
 */
function git(args: readonly string[], input?: string): string | null {
  try {
    return execFileSync('git', [...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      input,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
      maxBuffer: 64 * 2 ** 20,
    }).trim();
  } catch {
    return null;
  }
}

function gpuName(): string {
  try {
    return execSync(
      'nvidia-smi --query-gpu=name,driver_version --format=csv,noheader',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  } catch {
    return 'none detected';
  }
}

/**
 * Paths whose changes do not affect results: the reports a run writes,
 * Supabase CLI state, and the agent brief (untracked; were it ever tracked,
 * its edits would be ignored here too, which is acceptable for a prose file).
 */
export const IGNORED_PATHSPECS = [
  '.',
  ':(exclude)reports',
  ':(exclude)supabase/.temp',
  ':(exclude)CLAUDE.md',
] as const;

/**
 * Fingerprint of the working tree against HEAD: tracked diff plus the names
 * and contents of untracked files. Empty string when clean, null when git failed.
 */
export function workingTreeFingerprint(
  run: (args: readonly string[], input?: string) => string | null = git,
): string | null {
  const diff = run(['diff', 'HEAD', '--', ...IGNORED_PATHSPECS]);
  const untracked = run([
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    ...IGNORED_PATHSPECS,
  ]);
  if (diff === null || untracked === null) return null;
  const files = untracked
    .split('\0')
    .filter((f) => f !== '')
    .sort();
  const parts = [diff];
  if (files.length > 0) {
    // One process for every file, not one per file.
    const blobs = run(
      ['hash-object', '--stdin-paths'],
      `${files.join('\n')}\n`,
    )?.split(/\r?\n/);
    if (!blobs || blobs.length !== files.length) return null;
    files.forEach((file, i) => parts.push(`untracked ${file} ${blobs[i]}`));
  }
  return parts.filter((p) => p !== '').join('\n');
}

export function runContext(command: string): RunContext {
  const fingerprint = workingTreeFingerprint();
  const dirty = fingerprint !== '';
  return {
    command,
    commit: git(['rev-parse', '--short', 'HEAD']) ?? 'unknown',
    dirty,
    diffHash:
      fingerprint === null
        ? 'unknown'
        : dirty
          ? createHash('sha256').update(fingerprint).digest('hex').slice(0, 12)
          : null,
    date: new Date().toISOString(),
    node: process.version,
    cpu: cpus()[0]?.model.trim() ?? 'unknown',
    memoryGb: Math.round(totalmem() / 2 ** 30),
    gpu: gpuName(),
    embeddingDevice: embeddingDeviceFromEnv(process.env),
  };
}
