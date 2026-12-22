/** Provenance recorded with every report (rule B.1.6): command, commit, date, hardware. */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpus, totalmem } from 'node:os';

import { REPO_ROOT } from './supabase';

export interface RunContext {
  command: string;
  commit: string;
  /** True when tracked code differs from the commit (generated reports and local CLI state excluded). */
  dirty: boolean;
  /** SHA-256 (first 12 hex) of that diff, so runs on the same uncommitted code can be matched; null when clean. */
  diffHash: string | null;
  date: string;
  node: string;
  cpu: string;
  memoryGb: number;
  gpu: string;
}

function git(args: string): string {
  try {
    return execSync(`git ${args}`, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

function gpuName(): string {
  try {
    return execSync('nvidia-smi --query-gpu=name,driver_version --format=csv,noheader', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'none detected';
  }
}

/** Paths whose changes do not affect results: the reports a run writes and Supabase CLI state. */
const IGNORED_PATHS = "-- . ':(exclude)reports' ':(exclude)supabase/.temp'";

export function runContext(command: string): RunContext {
  const diff = git(`diff HEAD ${IGNORED_PATHS}`);
  const dirty = diff !== '' && diff !== 'unknown';
  return {
    command,
    commit: git('rev-parse --short HEAD'),
    dirty,
    diffHash: dirty ? createHash('sha256').update(diff).digest('hex').slice(0, 12) : null,
    date: new Date().toISOString(),
    node: process.version,
    cpu: cpus()[0]?.model.trim() ?? 'unknown',
    memoryGb: Math.round(totalmem() / 2 ** 30),
    gpu: gpuName(),
  };
}
