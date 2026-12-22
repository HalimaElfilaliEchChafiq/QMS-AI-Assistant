import 'server-only';

import { cache } from 'react';

import { getSupabaseServerClient } from '@kit/supabase/server-client';

export interface SidebarAccount {
  id: string;
  name: string | null;
  picture_url: string | null;
  role: string;
}

/**
 * The signed-in user's display fields, read on the server so the sidebar renders
 * the name on first paint instead of the email while the client query loads.
 * Cached per request; null when the row cannot be read.
 */
export const loadSidebarAccount = cache(
  async (userId: string): Promise<SidebarAccount | null> => {
    const { data } = await getSupabaseServerClient()
      .from('accounts')
      .select('id, name, picture_url, role')
      .eq('id', userId)
      .maybeSingle();
    return data ?? null;
  },
);
