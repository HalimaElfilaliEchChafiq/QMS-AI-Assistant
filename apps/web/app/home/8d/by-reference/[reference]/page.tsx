import { notFound, redirect } from 'next/navigation';

import { getSupabaseServerClient } from '@kit/supabase/server-client';

import pathsConfig from '~/config/paths.config';
import { decodeRouteParam } from '~/lib/route-param';

/**
 * Opens an 8D report from its reference ("8D-2026-017"), the form in which
 * insights and other generated text name it. Row-level security applies: a
 * reader without the clearance gets the same 404 as for a missing report.
 */
export default async function EightDByReferencePage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const reference = decodeRouteParam((await params).reference);
  if (reference === null) notFound();
  const { data, error } = await getSupabaseServerClient()
    .from('eight_d_reports')
    .select('id')
    .eq('reference', reference)
    .limit(1)
    .maybeSingle();
  if (error)
    throw new Error(`Could not look up the 8D report: ${error.message}`);
  if (!data) notFound();
  redirect(`${pathsConfig.app.eightD}/${data.id}`);
}
