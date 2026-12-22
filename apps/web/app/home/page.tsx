import type { AuditProgram, AuditProgramRequest } from '@kit/quality/audit-program';
import { EightDReportSchema } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { formatDate, todayIso } from '~/components/quality/format';
import { Panel } from '~/components/quality/panel';
import pathsConfig from '~/config/paths.config';
import {
  type ActionRecord,
  type ComplaintStatus,
  type ReviewRecord,
  complaintStatus,
  coverageHeatmap,
  reviewsDue,
  summarizeActions,
} from '~/lib/cockpit';

import {
  ActionsByPriority,
  ComplaintList,
  CoverageHeatmapView,
  KpiStrip,
  OpenActionsTable,
  ReviewsDueList,
} from './_components/cockpit/cockpit-sections';

export const metadata = { title: 'Cockpit' };

/** Open actions shown on the cockpit; the rest are counted. */
const ACTION_ROWS = 8;
/** Complaints listed: open first, then the most recently received. */
const COMPLAINT_ROWS = 5;

async function loadCockpit() {
  const client = getSupabaseServerClient();
  const [actions, complaints, programs, documents] = await Promise.all([
    client
      .from('quality_actions')
      .select('id, title, process, source, source_ref, action_priority, owner_name, due_date, status')
      .neq('status', 'done'),
    client.from('eight_d_reports').select('id, reference, title, customer, received_on, closed_on, report').order('received_on', { ascending: false }).limit(20),
    client.from('audit_programs').select('title, request, program, created_at').order('created_at', { ascending: false }).limit(1),
    client.from('documents').select('id, title, review_due, owner').not('review_due', 'is', null),
  ]);
  for (const result of [actions, complaints, programs, documents]) {
    if (result.error) throw new Error(`Could not load the cockpit: ${result.error.message}`);
  }
  return {
    actions: (actions.data ?? []) as ActionRecord[],
    complaints: complaints.data ?? [],
    program: programs.data?.[0] as { title: string; request: AuditProgramRequest; program: AuditProgram; created_at: string } | undefined,
    documents: (documents.data ?? []) as ReviewRecord[],
  };
}

export default async function CockpitPage() {
  const today = todayIso();
  const data = await loadCockpit();

  const actions = summarizeActions(data.actions, today);
  const reviews = reviewsDue(data.documents, today);
  const complaints: ComplaintStatus[] = data.complaints
    .flatMap((c) => {
      // A report that no longer matches the schema is skipped here and flagged on the 8D screen.
      const report = EightDReportSchema.safeParse(c.report);
      return report.success ? [complaintStatus({ ...c, report: report.data }, today)] : [];
    })
    .sort((a, b) => Number(a.closed) - Number(b.closed) || b.receivedOn.localeCompare(a.receivedOn))
    .slice(0, COMPLAINT_ROWS);
  const openComplaints = complaints.filter((c) => !c.closed);
  const processNames = Object.fromEntries((data.program?.request.processes ?? []).map((p) => [p.id, p.name]));
  const heatmap = data.program ? coverageHeatmap(data.program.program, processNames) : null;
  const overdueReviews = reviews.filter((r) => r.daysLeft < 0).length;

  return (
    <>
      <PageHeader title="Quality cockpit" description={`Riverton plant, ${formatDate(today)}`} />
      <PageBody>
        <div className="flex flex-col gap-4 pb-8">
          <KpiStrip
            items={[
              { label: 'Open actions', value: actions.open, detail: `${actions.overdue} overdue`, alert: actions.overdue > 0, href: '#open-actions' },
              {
                label: 'AP High open',
                value: actions.byPriority.H.open,
                detail: `${actions.byPriority.H.overdue} overdue`,
                alert: actions.byPriority.H.overdue > 0,
                href: '#open-actions',
              },
              {
                label: 'Open 8D reports',
                value: openComplaints.length,
                detail: openComplaints.length ? `oldest ${Math.max(...openComplaints.map((c) => c.ageDays))} d` : 'none open',
                href: pathsConfig.app.eightD,
              },
              {
                label: 'Document reviews due in 30 d',
                value: reviews.length,
                detail: `${overdueReviews} overdue`,
                alert: overdueReviews > 0,
                href: '#reviews',
              },
            ]}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div id="open-actions" className="xl:col-span-8">
              <Panel title="Open actions" description="Highest Action Priority first, then by due date. AP is computed from S, O and D, never by the model.">
                <OpenActionsTable actions={actions.list} today={today} limit={ACTION_ROWS} />
              </Panel>
            </div>
            <div className="flex flex-col gap-4 xl:col-span-4">
              <Panel title="Open actions by Action Priority">
                <ActionsByPriority summary={actions} />
              </Panel>
              <Panel title="Customer complaints" href={pathsConfig.app.eightD} hrefLabel="All 8D reports">
                <ComplaintList items={complaints} href={(id) => `${pathsConfig.app.eightD}/${id}`} />
              </Panel>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <Panel
                title="Audit coverage"
                description={data.program ? `${data.program.title}: planned audits per clause and process` : undefined}
                href={pathsConfig.app.audit}
                hrefLabel="Audit programme"
              >
                {heatmap ? (
                  <CoverageHeatmapView map={heatmap} programTitle={data.program!.title} />
                ) : (
                  <CoverageHeatmapView map={{ clauses: [], processes: [], cells: {}, uncovered: [], maxAudits: 0 }} programTitle="" />
                )}
              </Panel>
            </div>
            <div id="reviews" className="xl:col-span-4">
              <Panel title="Document reviews due" description="Overdue and due within 30 days" href={pathsConfig.app.adminDocuments} hrefLabel="Documents">
                <ReviewsDueList items={reviews} />
              </Panel>
            </div>
          </div>
        </div>
      </PageBody>
    </>
  );
}
