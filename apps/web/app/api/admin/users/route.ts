/**
 * -------------------------------------------------------
 * API Route: Admin Users Management
 * GET /api/admin/users (PATCH is /api/admin/users/:id)
 *
 * GET  — List all users (admin only, uses service_role to bypass RLS)
 * -------------------------------------------------------
 */
import { NextResponse } from 'next/server';

import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

import { laterOf } from '~/components/quality/format';
import { adminOrResponse } from '~/lib/server/verify-admin-api';

/** One page of the auth admin API; a plant QMS has far fewer accounts. */
const MAX_LISTED_USERS = 1000;

export async function GET() {
  try {
    const admin = await adminOrResponse();
    if (admin.response) return admin.response;
    const user = admin.user;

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
    // activity than the sign-in alone; one grouped query (a scan of the
    // trail, fine at a plant's size) for every account.
    const { data: activity, error: trailError } = await adminClient.rpc(
      'last_audit_activity',
    );
    if (trailError) throw trailError;
    const lastAction = new Map(
      (activity ?? []).map((row) => [row.user_id, row.last_at]),
    );

    return NextResponse.json({
      users: data.map((account) => ({
        ...account,
        last_active_at: laterOf(
          lastSignIn.get(account.id),
          lastAction.get(account.id),
        ),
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
