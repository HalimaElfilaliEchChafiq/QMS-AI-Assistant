import Link from 'next/link';

import { getConfiguredApTable } from '@kit/quality/ap-table-loader';
import { validatePfmeaRows } from '@kit/quality/pfmea';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { ApBadge } from '~/components/quality/ap-badge';
import { formatDate } from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import pathsConfig from '~/config/paths.config';
import { AP_ORDER } from '~/lib/cockpit';
import { apCounts } from '~/lib/pfmea-grid';

import { NewPfmeaDialog } from './_components/new-pfmea-dialog';

export const metadata = { title: 'PFMEA' };

export default async function PfmeaListPage() {
  // Row-level security returns the user's own reports, and every report for administrators.
  const { data, error } = await getSupabaseServerClient()
    .from('pfmea_reports')
    .select('id, process, product, rows, invalid_rows, created_at')
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Could not load PFMEA reports: ${error.message}`);

  const apTable = getConfiguredApTable();
  const reports = (data ?? []).map((r) => {
    // AP is recomputed from the stored ratings so the list always agrees with the grid.
    const validation = validatePfmeaRows(Array.isArray(r.rows) ? r.rows : [], apTable);
    const review = validation.invalid.length + (Array.isArray(r.invalid_rows) ? r.invalid_rows.length : 0);
    return { ...r, rowCount: validation.rows.length, review, counts: apCounts(validation.rows.map((row) => row.actionPriority)) };
  });

  return (
    <>
      <PageHeader title="PFMEA" description="Process FMEAs per AIAG-VDA: failure chains, S/O/D ratings and the Action Priority computed from the table.">
        <NewPfmeaDialog />
      </PageHeader>
      <PageBody>
        <Panel title={`${reports.length} PFMEA${reports.length === 1 ? '' : 's'}`} className="mb-8">
          {reports.length === 0 ? (
            <PanelEmpty>No PFMEA yet. Start one from a process and its known failure concerns.</PanelEmpty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left text-xs">
                    <th scope="col" className="py-2 pr-4 pl-4 font-medium">Process</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Rows</th>
                    {AP_ORDER.map((ap) => (
                      <th key={ap} scope="col" className="py-2 pr-4 font-medium">
                        <ApBadge ap={ap} />
                      </th>
                    ))}
                    <th scope="col" className="py-2 pr-4 font-medium">Needs review</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r) => (
                    <tr key={r.id} className="hover:bg-surface-sunken border-b last:border-b-0">
                      <td className="py-2.5 pr-4 pl-4">
                        <Link href={`${pathsConfig.app.pfmea}/${r.id}`} className="text-primary font-medium hover:underline focus-visible:underline">
                          {r.process}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4">{r.product}</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">{r.rowCount}</td>
                      {AP_ORDER.map((ap) => (
                        <td key={ap} className="py-2.5 pr-4 pl-1 tabular-nums">
                          {r.counts[ap]}
                        </td>
                      ))}
                      <td className="py-2.5 pr-4 tabular-nums">
                        {r.review > 0 ? <span className="text-warning font-medium">{r.review} rows</span> : <span className="text-muted-foreground">None</span>}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap tabular-nums">{formatDate(String(r.created_at).slice(0, 10))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </PageBody>
    </>
  );
}
