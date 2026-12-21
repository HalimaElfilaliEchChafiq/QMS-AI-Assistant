/** Provenance recorded with every report (rule B.1.6): command, commit, date, hardware. */
import { execSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';

import { REPO_ROOT } from './supabase';

export interface RunContext {
  command: string;
  commit: string;
  dirty: boolean;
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

export function runContext(command: string): RunContext {
  return {
    command,
    commit: git('rev-parse --short HEAD'),
    dirty: git('status --porcelain') !== '',
    date: new Date().toISOString(),
    node: process.version,
    cpu: cpus()[0]?.model.trim() ?? 'unknown',
    memoryGb: Math.round(totalmem() / 2 ** 30),
    gpu: gpuName(),
  };
}
