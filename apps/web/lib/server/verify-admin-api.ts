import 'server-only';

import { getSupabaseServerClient } from '@kit/supabase/server-client';

export class AdminAuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
  ) {
    super(message);
    this.name = 'AdminAuthError';
  }
}

/** For API routes: resolves the admin user or throws AdminAuthError (401/403). */
export async function verifyAdminForApi() {
  const client = getSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) throw new AdminAuthError('Unauthorized', 401);

  const { data: account } = await client
    .from('accounts')
    .select('role')
    .eq('id', user.id)
    .single();
  if (account?.role !== 'admin')
    throw new AdminAuthError('Admin access required', 403);
  return user;
}
