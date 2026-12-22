import { type SupabaseClient } from '@supabase/supabase-js';

import { describe, expect, it, vi } from 'vitest';

import { getEpisodicMemory, getSemanticMemory } from '../memory';

/** A query builder that resolves every chain to the given result. */
function clientReturning(result: {
  data: unknown;
  error: unknown;
}): SupabaseClient {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order'])
    builder[method] = () => builder;
  builder.limit = () => Promise.resolve(result);
  return { from: () => builder } as unknown as SupabaseClient;
}

describe('memory failures', () => {
  it('reports a failed episodic read and continues without history', async () => {
    const warn = vi.fn();
    const failure = { message: 'connection reset' };
    const memory = await getEpisodicMemory(
      clientReturning({ data: null, error: failure }),
      'session-1',
      5,
      warn,
    );
    expect(memory).toEqual({ messages: [] });
    expect(warn).toHaveBeenCalledWith(
      'Episodic memory: fetching messages failed',
      failure,
    );
  });

  it('reports a failed semantic read and continues without facts', async () => {
    const warn = vi.fn();
    const failure = { message: 'permission denied' };
    expect(
      await getSemanticMemory(
        clientReturning({ data: null, error: failure }),
        'user-1',
        5,
        warn,
      ),
    ).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      'Semantic memory: fetching facts failed',
      failure,
    );
  });

  it('returns episodic messages oldest first and does not warn on success', async () => {
    const warn = vi.fn();
    const rows = [
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'first' },
    ];
    const memory = await getEpisodicMemory(
      clientReturning({ data: rows, error: null }),
      'session-1',
      5,
      warn,
    );
    expect(memory.messages.map((m) => m.content)).toEqual(['first', 'second']);
    expect(warn).not.toHaveBeenCalled();
  });
});
