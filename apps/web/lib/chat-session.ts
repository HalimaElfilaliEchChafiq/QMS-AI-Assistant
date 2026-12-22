import type { SupabaseClient } from '@supabase/supabase-js';

import { z } from 'zod';

import type { Database } from './database.types';

const SessionId = z.string().uuid();

/**
 * Confirms that a client-supplied chat session belongs to the signed-in user before
 * the chat route touches it with the service-role client (which bypasses RLS).
 * Reads with the user's own client, so row-level security and the explicit
 * user_id filter must both agree. Returns false for a malformed, unknown or
 * foreign id.
 */
export async function ownsChatSession(
  userClient: SupabaseClient<Database>,
  userId: string,
  sessionId: unknown,
): Promise<boolean> {
  const parsed = SessionId.safeParse(sessionId);
  if (!parsed.success) return false;
  const { data, error } = await userClient
    .from('chat_sessions')
    .select('id')
    .eq('id', parsed.data)
    .eq('user_id', userId)
    .maybeSingle();
  return !error && data !== null;
}
