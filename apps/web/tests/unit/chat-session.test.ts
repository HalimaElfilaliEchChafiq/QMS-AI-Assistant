import type { SupabaseClient } from '@supabase/supabase-js';

import { describe, expect, it } from 'vitest';

import { ownsChatSession } from '../../lib/chat-session';
import type { Database } from '../../lib/database.types';

type Client = SupabaseClient<Database>;

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';

/** A user client whose chat_sessions table holds one session owned by OWNER. */
function client(rows: Array<{ id: string; user_id: string }>) {
  const calls: Array<[string, string]> = [];
  const reader = {
    from: () => ({
      select: () => ({
        eq: (c1: string, v1: string) => ({
          eq: (c2: string, val2: string) => ({
            maybeSingle: async () => {
              calls.push([c1, v1], [c2, val2]);
              const row = rows.find(
                (r) =>
                  r[c1 as keyof typeof r] === v1 &&
                  r[c2 as keyof typeof r] === val2,
              );
              return { data: row ? { id: row.id } : null, error: null };
            },
          }),
        }),
      }),
    }),
  };
  return { reader: reader as unknown as Client, calls };
}

describe('ownsChatSession', () => {
  const rows = [{ id: SESSION, user_id: OWNER }];

  it('accepts the owner of the session', async () => {
    const { reader, calls } = client(rows);
    expect(await ownsChatSession(reader, OWNER, SESSION)).toBe(true);
    expect(calls).toContainEqual(['user_id', OWNER]);
  });

  it("rejects another user's session id", async () => {
    const { reader } = client(rows);
    expect(await ownsChatSession(reader, OTHER, SESSION)).toBe(false);
  });

  it('rejects an unknown session id', async () => {
    const { reader } = client(rows);
    expect(await ownsChatSession(reader, OWNER, OTHER)).toBe(false);
  });

  it('rejects malformed ids without querying', async () => {
    for (const bad of [
      '',
      'not-a-uuid',
      42,
      null,
      { id: SESSION },
      `${SESSION}' or 1=1`,
    ]) {
      const { reader, calls } = client(rows);
      expect(await ownsChatSession(reader, OWNER, bad)).toBe(false);
      expect(calls).toHaveLength(0);
    }
  });

  it('treats a query error as not owned', async () => {
    const failing = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: SESSION },
                error: { message: 'boom' },
              }),
            }),
          }),
        }),
      }),
    };
    expect(
      await ownsChatSession(failing as unknown as Client, OWNER, SESSION),
    ).toBe(false);
  });
});
