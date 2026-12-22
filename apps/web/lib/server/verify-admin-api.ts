import 'server-only';

import { NextResponse } from 'next/server';

import type { User } from '@supabase/supabase-js';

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

/**
 * For API routes that answer directly: the admin user, or the 401/403
 * response to return. Other errors are rethrown.
 */
export async function adminOrResponse(): Promise<
  { user: User; response?: never } | { user?: never; response: NextResponse }
> {
  try {
    return { user: await verifyAdminForApi() };
  } catch (error) {
    if (error instanceof AdminAuthError)
      return {
        response: NextResponse.json(
          { error: error.message },
          { status: error.status },
        ),
      };
    throw error;
  }
}
