import { getConfiguredApTable } from '@kit/quality/ap-table-loader';
import { validatePfmeaRows } from '@kit/quality/pfmea';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { Panel, PanelEmpty } from '~/components/quality/panel';
import { apCounts } from '~/lib/pfmea-grid';

import { NewPfmeaDialog } from './_components/new-pfmea-dialog';
import { type PfmeaSummary, PfmeaTable } from './_components/pfmea-table';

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
    const validation = validatePfmeaRows(
      Array.isArray(r.rows) ? r.rows : [],
      apTable,
    );
    const review =
      validation.invalid.length +
      (Array.isArray(r.invalid_rows) ? r.invalid_rows.length : 0);
    const counts = apCounts(validation.rows.map((row) => row.actionPriority));
    return {
      id: r.id,
      process: r.process,
      product: r.product,
      rowCount: validation.rows.length,
      review,
      counts: { H: counts.H, M: counts.M, L: counts.L },
      createdOn: String(r.created_at).slice(0, 10),
    } satisfies PfmeaSummary;
  });

  return (
    <>
      <PageHeader
        title="PFMEA"
        description="Process FMEAs per AIAG-VDA: failure chains, S/O/D ratings and the Action Priority computed from the table."
      >
        <NewPfmeaDialog />
      </PageHeader>
      <PageBody>
        <div className="mb-8">
          {reports.length === 0 ? (
            <Panel title="PFMEAs">
              <PanelEmpty>
                No PFMEA yet. Start one from a process and its known failure
                concerns.
              </PanelEmpty>
            </Panel>
          ) : (
            <PfmeaTable reports={reports} />
          )}
        </div>
      </PageBody>
    </>
  );
}
