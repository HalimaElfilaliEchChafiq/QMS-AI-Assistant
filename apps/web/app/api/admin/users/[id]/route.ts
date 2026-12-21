/**
 * PATCH /api/admin/users/[id]
 *
 * Changes a user's role and/or criticality level through the audited
 * `admin_set_user_access` database function. The function runs with the
 * caller's identity, re-checks that the caller is an administrator, locks the
 * admin rows, refuses self-demotion and removal of the last administrator, and
 * writes the audit-trail entry in the same transaction.
 */

import { NextRequest, NextResponse } from 'next/server';

import { z } from 'zod';

import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { AdminAuthError, verifyAdminForApi } from '~/lib/server/verify-admin-api';

const bodySchema = z
  .object({
    role: z.enum(['admin', 'user']).optional(),
    criticality_level: z.enum(['low', 'medium', 'high']).optional(),
  })
  .strict()
  .refine((body) => body.role !== undefined || body.criticality_level !== undefined, {
    message: 'Provide role or criticality_level',
  });

/** Maps Postgres error codes raised by admin_set_user_access to HTTP responses. */
const RPC_ERRORS: Record<string, { status: number; message: string }> = {
  '42501': { status: 403, message: 'Admin access required' },
  P0002: { status: 404, message: 'User not found' },
  '22023': { status: 409, message: 'Administrators cannot remove their own admin role' },
};

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const logger = await getLogger();
  try {
    await verifyAdminForApi();

    const { id: targetUserId } = await params;
    if (!z.string().uuid().safeParse(targetUserId).success) {
      return NextResponse.json({ error: 'Invalid user id' }, { status: 400 });
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, { status: 400 });
    }

    const client = getSupabaseServerClient();
    const { data: current, error: readError } = await client
      .from('accounts')
      .select('role, criticality_level')
      .eq('id', targetUserId)
      .maybeSingle();
    if (readError) throw readError;
    if (!current) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    const { error } = await client.rpc('admin_set_user_access', {
      target_user_id: targetUserId,
      new_role: parsed.data.role ?? current.role,
      new_criticality: parsed.data.criticality_level ?? current.criticality_level,
    });
    if (error) {
      const mapped = error.code ? RPC_ERRORS[error.code] : undefined;
      if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
      throw error;
    }

    const { data: user } = await client
      .from('accounts')
      .select('id, name, email, role, criticality_level')
      .eq('id', targetUserId)
      .single();
    return NextResponse.json({ success: true, user });
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logger.error({ error }, 'Admin user update failed');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
