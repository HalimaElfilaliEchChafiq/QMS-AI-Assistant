import { notFound, redirect } from 'next/navigation';

import { getSupabaseServerClient } from '@kit/supabase/server-client';

import pathsConfig from '~/config/paths.config';
import { decodeRouteParam } from '~/lib/route-param';

/**
 * Opens the latest PFMEA of a process ("HSG-100 housing line"), the form in
 * which insights name it. Row-level security applies as on the PFMEA list.
 */
export default async function PfmeaByProcessPage({
  params,
}: {
  params: Promise<{ process: string }>;
}) {
  const process = decodeRouteParam((await params).process);
  if (process === null) notFound();
  const { data, error } = await getSupabaseServerClient()
    .from('pfmea_reports')
    .select('id')
    .eq('process', process)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not look up the PFMEA: ${error.message}`);
  if (!data) notFound();
  redirect(`${pathsConfig.app.pfmea}/${data.id}`);
}
