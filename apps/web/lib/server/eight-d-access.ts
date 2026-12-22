import type { SupabaseClient } from '@supabase/supabase-js';

import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

import type { Database } from '~/lib/database.types';

export type Criticality = Database['public']['Enums']['criticality_level'];

const ORDER: Record<Criticality, number> = { low: 1, medium: 2, high: 3 };

function isCriticality(value: unknown): value is Criticality {
  return value === 'low' || value === 'medium' || value === 'high';
}

/** The highest of the given levels; unknown values are ignored, none gives null. */
export function highestCriticality(
  levels: readonly unknown[],
): Criticality | null {
  let best: Criticality | null = null;
  for (const level of levels) {
    if (isCriticality(level) && (!best || ORDER[level] > ORDER[best]))
      best = level;
  }
  return best;
}

/** True when the signed-in user created the report or is an admin. */
export async function canEditEightD(
  supabase: SupabaseClient<Database>,
  userId: string,
  createdBy: string | null,
): Promise<boolean> {
  if (createdBy === userId) return true;
  const { data: account } = await supabase
    .from('accounts')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  return account?.role === 'admin';
}

/**
 * Raises the report's criticality to `level` when the caller may edit it and
 * the level is higher than the stored one; never lowers it. A D4 draft built
 * from a High procedure makes the report High, so readers without that
 * clearance stop seeing it (migration 20261222001000).
 *
 * Returns the level now stored and, when the caller's copy was current
 * (`expectedUpdatedAt` matched), the report's new `updated_at` for the
 * editor's next save. When someone saved in between, `updatedAt` is null: the
 * editor keeps its old version, so its next save is refused as stale instead
 * of overwriting the other save. The raise itself always happens, so drafted
 * text never sits in a report below its clearance. Null when the report is
 * not editable by the caller.
 */
export async function raiseEightDCriticality(
  supabase: SupabaseClient<Database>,
  userId: string,
  reportId: string,
  level: Criticality,
  expectedUpdatedAt: string,
): Promise<{ criticality: Criticality; updatedAt: string | null } | null> {
  const { data: stored } = await supabase
    .from('eight_d_reports')
    .select('created_by, criticality, updated_at')
    .eq('id', reportId)
    .maybeSingle();
  if (!stored || !(await canEditEightD(supabase, userId, stored.created_by)))
    return null;
  const current =
    Date.parse(expectedUpdatedAt) === Date.parse(stored.updated_at);
  if (ORDER[level] <= ORDER[stored.criticality])
    return {
      criticality: stored.criticality,
      updatedAt: current ? stored.updated_at : null,
    };
  const admin = getSupabaseServerAdminClient();
  // Conditional on the version read above, so a save that lands in between is noticed.
  const { data: inPlace, error } = await admin
    .from('eight_d_reports')
    .update({ criticality: level })
    .eq('id', reportId)
    .eq('updated_at', stored.updated_at)
    .select('criticality, updated_at')
    .maybeSingle();
  if (error)
    throw new Error(`Could not raise the report criticality: ${error.message}`);
  if (inPlace)
    return {
      criticality: inPlace.criticality,
      updatedAt: current ? inPlace.updated_at : null,
    };
  const { data: raised, error: retryError } = await admin
    .from('eight_d_reports')
    .update({ criticality: level })
    .eq('id', reportId)
    .select('criticality')
    .single();
  if (retryError)
    throw new Error(
      `Could not raise the report criticality: ${retryError.message}`,
    );
  return { criticality: raised.criticality, updatedAt: null };
}
