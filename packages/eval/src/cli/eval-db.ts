/**
 * pnpm eval:db <start|stop|reset|status>
 *
 * Manages the evaluation database, a second local Supabase stack generated
 * from supabase/ (see ../eval-stack.ts). start and reset regenerate
 * .eval-stack/supabase/ from the root config and migrations first, so the
 * eval schema always matches the app's.
 */
import { execSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { EVAL_PROJECT_ID, evalWorkdir, toEvalConfig } from '../eval-stack';
import { REPO_ROOT, supabaseCommand } from '../supabase';

const COMMANDS = ['start', 'stop', 'reset', 'status'] as const;
type Command = (typeof COMMANDS)[number];

function syncProject(): string {
  const source = join(REPO_ROOT, 'supabase');
  const workdir = evalWorkdir(REPO_ROOT);
  const target = join(workdir, 'supabase');
  mkdirSync(target, { recursive: true });
  writeFileSync(
    join(target, 'config.toml'),
    toEvalConfig(readFileSync(join(source, 'config.toml'), 'utf8')),
  );
  // Replace, never merge: a migration deleted at the root must not survive here.
  for (const dir of ['migrations', 'tests']) {
    rmSync(join(target, dir), { recursive: true, force: true });
    if (existsSync(join(source, dir)))
      cpSync(join(source, dir), join(target, dir), { recursive: true });
  }
  const seed = join(source, 'seed.sql');
  if (existsSync(seed)) cpSync(seed, join(target, 'seed.sql'));
  return workdir;
}

function supabase(workdir: string, args: string[]): void {
  execSync(supabaseCommand(workdir, args), {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
}

function main(): void {
  const command = process.argv[2] as Command | undefined;
  if (!command || !COMMANDS.includes(command)) {
    process.stderr.write(`Usage: pnpm eval:db <${COMMANDS.join('|')}>\n`);
    process.exit(2);
  }
  const workdir =
    command === 'start' || command === 'reset'
      ? syncProject()
      : evalWorkdir(REPO_ROOT);
  if (command === 'start') {
    supabase(workdir, ['start']);
    process.stdout.write(
      `Eval stack "${EVAL_PROJECT_ID}" is up. The evaluation CLIs find it on their own.\n`,
    );
  } else if (command === 'reset') {
    supabase(workdir, ['db', 'reset']);
  } else {
    supabase(workdir, [command]);
  }
}

main();
