import { notFound, redirect } from 'next/navigation';

import { getSupabaseServerClient } from '@kit/supabase/server-client';

import pathsConfig from '~/config/paths.config';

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
  const { reference } = await params;
  const { data, error } = await getSupabaseServerClient()
    .from('eight_d_reports')
    .select('id')
    .eq('reference', decodeURIComponent(reference))
    .limit(1)
    .maybeSingle();
  if (error)
    throw new Error(`Could not look up the 8D report: ${error.message}`);
  if (!data) notFound();
  redirect(`${pathsConfig.app.eightD}/${data.id}`);
}
