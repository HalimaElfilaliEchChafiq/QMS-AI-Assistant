import { EightDReportSchema } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { todayIso } from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import { complaintStatus } from '~/lib/cockpit';

import { type EightDRow, EightDTable } from './_components/eight-d-table';
import { NewEightDDialog } from './_components/new-eight-d-dialog';

export const metadata = { title: '8D reports' };

export default async function EightDListPage() {
  const today = todayIso();
  const { data, error } = await getSupabaseServerClient()
    .from('eight_d_reports')
    .select(
      'id, reference, title, customer, part, received_on, closed_on, report',
    )
    .order('received_on', { ascending: false });
  if (error) throw new Error(`Could not load 8D reports: ${error.message}`);

  const rows = (data ?? []).map((r): EightDRow => {
    const parsed = EightDReportSchema.safeParse(r.report);
    const status = parsed.success
      ? complaintStatus({ ...r, report: parsed.data }, today)
      : null;
    return {
      id: r.id,
      reference: r.reference,
      title: r.title,
      customer: r.customer,
      part: r.part,
      receivedOn: r.received_on,
      complaintRef: parsed.success ? parsed.data.complaint.reference : null,
      owner: parsed.success ? parsed.data.d1Team.leader.trim() || null : null,
      status: status && {
        closed: status.closed,
        ageDays: status.ageDays,
        completedSteps: status.completedSteps,
        currentStep: status.currentStep,
      },
    };
  });

  return (
    <>
      <PageHeader
        title="8D reports"
        description="Customer complaints worked through the eight disciplines, from team to closure."
      >
        <NewEightDDialog today={today} />
      </PageHeader>
      <PageBody>
        <div className="mb-8">
          {rows.length === 0 ? (
            <Panel title="8D reports">
              <PanelEmpty>
                No 8D report yet. Open one when a customer complaint arrives.
              </PanelEmpty>
            </Panel>
          ) : (
            <EightDTable rows={rows} />
          )}
        </div>
      </PageBody>
    </>
  );
}
