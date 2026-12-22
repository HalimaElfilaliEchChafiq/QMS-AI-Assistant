import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  DISABLED_SECTIONS,
  EVAL_API_PORT,
  EVAL_PORT_OFFSET,
  EVAL_PROJECT_ID,
  EvalStackConfigError,
  isAppStackUrl,
  isEvalStackUrl,
  toEvalConfig,
} from '../eval-stack';
import {
  REPO_ROOT,
  findAppConnection,
  findEvalConnection,
  parseStatusEnv,
  supabaseCommand,
} from '../supabase';

const ROOT_CONFIG = readFileSync(
  join(REPO_ROOT, 'supabase/config.toml'),
  'utf8',
);

function ports(config: string): number[] {
  return [
    ...config.matchAll(/^\s*(?:port|shadow_port|inspector_port)\s*=\s*(\d+)/gm),
  ].map((m) => Number(m[1]));
}

function sectionEnabled(config: string, section: string): string | undefined {
  const lines = config.split('\n');
  const start = lines.findIndex((l) => l.trim() === `[${section}]`);
  const next = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  return lines
    .slice(start + 1, next === -1 ? undefined : next)
    .find((l) => /^\s*enabled\s*=/.test(l));
}

describe('toEvalConfig on the real supabase/config.toml', () => {
  const evalConfig = toEvalConfig(ROOT_CONFIG);

  it('renames the project so containers and volumes are separate', () => {
    expect(evalConfig).toMatch(
      new RegExp(`^project_id = "${EVAL_PROJECT_ID}"`, 'm'),
    );
    expect(evalConfig).not.toMatch(/^project_id = "qms-ai-assistant"$/m);
  });

  it('shifts every port by the offset, so no port is shared with the app stack', () => {
    const before = ports(ROOT_CONFIG);
    const after = ports(evalConfig);
    expect(after).toEqual(before.map((p) => p + EVAL_PORT_OFFSET));
    expect(after.filter((p) => before.includes(p))).toEqual([]);
    expect(after).toContain(EVAL_API_PORT);
  });

  it('disables the services an evaluation does not use', () => {
    for (const section of DISABLED_SECTIONS)
      expect(sectionEnabled(evalConfig, section)).toMatch(/=\s*false/);
  });

  it('leaves every other line unchanged', () => {
    const a = ROOT_CONFIG.split(/\r?\n/);
    const b = evalConfig.split('\n');
    expect(b).toHaveLength(a.length);
    const changed = a.filter((line, i) => line !== b[i]);
    expect(changed.length).toBe(
      1 +
        ports(ROOT_CONFIG).length +
        DISABLED_SECTIONS.filter((s) =>
          /true/.test(sectionEnabled(ROOT_CONFIG, s) ?? ''),
        ).length,
    );
    expect(sectionEnabled(evalConfig, 'api')).toBe(
      sectionEnabled(ROOT_CONFIG, 'api'),
    );
    expect(sectionEnabled(evalConfig, 'storage')).toBe(
      sectionEnabled(ROOT_CONFIG, 'storage'),
    );
  });
});

describe('toEvalConfig on malformed input', () => {
  it('refuses a config without project_id', () => {
    expect(() => toEvalConfig('[studio]\nenabled = true\n')).toThrow(
      EvalStackConfigError,
    );
  });

  it('refuses a config where a section to disable has no enabled key', () => {
    expect(() => toEvalConfig('project_id = "x"\n[api]\nport = 1\n')).toThrow(
      /\[studio\]/,
    );
  });

  it('keeps a trailing comment on a port line', () => {
    const minimal = `project_id = "x"\n[api]\nport = 54321 # API\n${DISABLED_SECTIONS.map((s) => `[${s}]\nenabled = true`).join('\n')}`;
    expect(toEvalConfig(minimal)).toContain('port = 55321 # API');
  });
});

describe('stack URLs', () => {
  it('tells the app stack from the eval stack by port', () => {
    expect(isAppStackUrl('http://127.0.0.1:54321')).toBe(true);
    expect(isEvalStackUrl('http://127.0.0.1:54321')).toBe(false);
    expect(isEvalStackUrl(`http://127.0.0.1:${EVAL_API_PORT}`)).toBe(true);
    expect(isAppStackUrl(`http://localhost:${EVAL_API_PORT}`)).toBe(false);
  });
});

const status = (url: string) =>
  `API_URL="${url}"\nANON_KEY="anon"\nSERVICE_ROLE_KEY="service"\n`;

describe('findEvalConnection', () => {
  it('uses the EVAL_ variables when all three are set', () => {
    const conn = findEvalConnection(
      {
        EVAL_SUPABASE_URL: 'http://ci:1',
        EVAL_SUPABASE_ANON_KEY: 'a',
        EVAL_SUPABASE_SERVICE_ROLE_KEY: 's',
      },
      () => {
        throw new Error('status must not run');
      },
    );
    expect(conn).toEqual({ url: 'http://ci:1', anonKey: 'a', serviceKey: 's' });
  });

  it('ignores the app variables, so a shell set up for the app cannot target the demo', () => {
    const seen: Array<string | null> = [];
    const conn = findEvalConnection(
      {
        SUPABASE_URL: 'http://127.0.0.1:54321',
        SUPABASE_ANON_KEY: 'a',
        SUPABASE_SERVICE_ROLE_KEY: 's',
      },
      (workdir) => {
        seen.push(workdir);
        return status(`http://127.0.0.1:${EVAL_API_PORT}`);
      },
    );
    expect(seen).toEqual(['.eval-stack']);
    expect(conn.url).toBe(`http://127.0.0.1:${EVAL_API_PORT}`);
  });

  it('explains how to start the eval stack when it is down', () => {
    expect(() => findEvalConnection({}, () => null)).toThrow(
      /pnpm eval:db start/,
    );
  });

  it('refuses a status that reports the app stack', () => {
    expect(() =>
      findEvalConnection({}, () => status('http://127.0.0.1:54321')),
    ).toThrow(/app and demo stack/);
  });
});

describe('findAppConnection', () => {
  it('reads the root project when no variable is set', () => {
    const seen: Array<string | null> = [];
    findAppConnection({}, (workdir) => {
      seen.push(workdir);
      return status('http://127.0.0.1:54321');
    });
    expect(seen).toEqual([null]);
  });

  it('refuses the eval stack, so the demo is never seeded there', () => {
    expect(() =>
      findAppConnection({
        SUPABASE_URL: `http://127.0.0.1:${EVAL_API_PORT}`,
        SUPABASE_ANON_KEY: 'a',
        SUPABASE_SERVICE_ROLE_KEY: 's',
      }),
    ).toThrow(/evaluation stack/);
  });
});

describe('parseStatusEnv', () => {
  it('returns null when a key is missing', () => {
    expect(parseStatusEnv('API_URL="http://x:1"\nANON_KEY="a"\n')).toBeNull();
  });
});

describe('supabaseCommand', () => {
  it('leaves plain parts bare so cmd.exe does not strip the quotes of the first token', () => {
    expect(supabaseCommand('.eval-stack', ['status', '-o', 'env'])).toBe(
      'npx supabase --workdir .eval-stack status -o env',
    );
    expect(supabaseCommand(null, ['db', 'reset'])).toBe(
      'npx supabase db reset',
    );
  });

  it('quotes a path with spaces', () => {
    expect(supabaseCommand('C:\\Users\\A B\\.eval-stack', ['start'])).toBe(
      'npx supabase --workdir "C:\\Users\\A B\\.eval-stack" start',
    );
  });

  it('refuses a part with a double quote', () => {
    expect(() => supabaseCommand('a"b', ['start'])).toThrow(/double quote/);
  });
});
