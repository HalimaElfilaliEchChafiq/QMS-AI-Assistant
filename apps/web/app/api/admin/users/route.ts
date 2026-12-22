/**
 * -------------------------------------------------------
 * API Route: Admin Users Management
 * GET + PATCH /api/admin/users
 *
 * GET  — List all users (admin only, uses service_role to bypass RLS)
 * -------------------------------------------------------
 */
import { NextResponse } from 'next/server';

import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { laterOf } from '~/components/quality/format';

/** One page of the auth admin API; a plant QMS has far fewer accounts. */
const MAX_LISTED_USERS = 1000;

async function verifyAdmin() {
  const userClient = getSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await userClient.auth.getUser();
  if (error || !user) return null;

  const adminClient = getSupabaseServerAdminClient();
  const { data: account } = await adminClient
    .from('accounts')
    .select('role')
    .eq('id', user.id)
    .single();

  if (!account || account.role !== 'admin') return null;
  return user;
}

export async function GET() {
  try {
    const user = await verifyAdmin();
    if (!user) {
      return NextResponse.json(
        { error: 'Forbidden — admin access required' },
        { status: 403 },
      );
    }

    const adminClient = getSupabaseServerAdminClient();
    const { data, error } = await adminClient
      .from('accounts')
      .select('id, name, email, role, criticality_level, created_at')
      .order('created_at', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Last sign-in lives in auth.users, which only the admin API reads.
    const { data: auth, error: authError } =
      await adminClient.auth.admin.listUsers({ perPage: MAX_LISTED_USERS });
    if (authError) throw authError;
    const lastSignIn = new Map(
      auth.users.map((u) => [u.id, u.last_sign_in_at ?? null]),
    );
    // Sessions last for weeks, so the latest audited action says more about
    // activity than the sign-in alone; one indexed lookup per account.
    const lastAction = await Promise.all(
      data.map(async (account) => {
        const { data: entry, error: trailError } = await adminClient
          .from('audit_trail')
          .select('created_at')
          .eq('user_id', account.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (trailError) throw trailError;
        return entry?.created_at ?? null;
      }),
    );

    return NextResponse.json({
      users: data.map((account, i) => ({
        ...account,
        last_active_at: laterOf(lastSignIn.get(account.id), lastAction[i]),
      })),
      currentUserId: user.id,
    });
  } catch (err) {
    (await getLogger()).error({ err }, 'Listing users failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}
