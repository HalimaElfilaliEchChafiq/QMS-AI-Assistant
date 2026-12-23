import type {
  AuditProgram,
  AuditProgramRequest,
} from '@kit/quality/audit-program';
import { EightDReportSchema } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import {
  formatDate,
  programmeName,
  todayIso,
} from '~/components/quality/format';
import { Panel } from '~/components/quality/panel';
import pathsConfig from '~/config/paths.config';
import {
  type ActionRecord,
  type ComplaintStatus,
  type ReviewRecord,
  actionsByOwner,
  compareComplaints,
  complaintStatus,
  coverageHeatmap,
  daysBetween,
  heatmapByChapter,
  processesByRisk,
  reviewsDue,
  summarizeActions,
} from '~/lib/cockpit';

import { NewEightDDialog } from './8d/_components/new-eight-d-dialog';
import {
  ActionsByOwner,
  ComplaintList,
  CoverageHeatmapView,
  KpiStrip,
  OpenActionsTable,
  ReviewsDueList,
} from './_components/cockpit/cockpit-sections';

export const metadata = { title: 'Cockpit' };

/** Chapter titles of the ISO 9001 / IATF 16949 structure, in our own short words. */
const CHAPTER_TITLE: Record<string, string> = {
  '4': 'Context',
  '5': 'Leadership',
  '6': 'Planning',
  '7': 'Support',
  '8': 'Operation',
  '9': 'Performance evaluation',
  '10': 'Improvement',
};

/** Open actions shown on the cockpit; the rest are counted. */
const ACTION_ROWS = 6;
/** Complaints listed: open first, then the most recently received. */
const COMPLAINT_ROWS = 3;
/** Read a few more than listed, so a report skipped for a schema problem leaves no gap. */
const COMPLAINT_FETCH = COMPLAINT_ROWS * 2;

async function loadCockpit() {
  const client = getSupabaseServerClient();
  const complaintColumns =
    'id, reference, title, customer, received_on, closed_on, report';
  const [
    actions,
    openComplaints,
    recentComplaints,
    openReports,
    programs,
    documents,
    auth,
  ] = await Promise.all([
    // Open actions with the AP of the PFMEA row each one cites, read at query time (migration 20261222001100).
    client.rpc('open_quality_actions'),
    // Open complaints come first however old they are, so they are read on their own.
    client
      .from('eight_d_reports')
      .select(complaintColumns)
      .is('closed_on', null)
      .order('received_on', { ascending: false })
      .limit(COMPLAINT_FETCH),
    client
      .from('eight_d_reports')
      .select(complaintColumns)
      .order('received_on', { ascending: false })
      .limit(COMPLAINT_FETCH),
    // Counted on their own: the list above is capped, the KPI must not be.
    client
      .from('eight_d_reports')
      .select('received_on')
      .is('closed_on', null)
      .order('received_on', { ascending: true }),
    client
      .from('audit_programs')
      .select('title, request, program, created_at')
      .order('created_at', { ascending: false })
      .limit(1),
    client
      .from('documents')
      .select('id, title, review_due, owner')
      .not('review_due', 'is', null),
    client.auth.getUser(),
  ]);
  for (const result of [
    actions,
    openComplaints,
    recentComplaints,
    openReports,
    programs,
    documents,
  ]) {
    if (result.error)
      throw new Error(`Could not load the cockpit: ${result.error.message}`);
  }
  const { data: account } = auth.data.user
    ? await client
        .from('accounts')
        .select('role')
        .eq('id', auth.data.user.id)
        .maybeSingle()
    : { data: null };
  return {
    isAdmin: account?.role === 'admin',
    openReports: openReports.data ?? [],
    actions: (actions.data ?? []) as ActionRecord[],
    complaints: [
      ...new Map(
        [...(openComplaints.data ?? []), ...(recentComplaints.data ?? [])].map(
          (c) => [c.id, c],
        ),
      ).values(),
    ],
    program: programs.data?.[0] as
      | {
          title: string;
          request: AuditProgramRequest;
          program: AuditProgram;
          created_at: string;
        }
      | undefined,
    documents: (documents.data ?? []) as ReviewRecord[],
  };
}

export default async function CockpitPage({
  searchParams,
}: {
  searchParams: Promise<{ actions?: string }>;
}) {
  const showAllActions = (await searchParams).actions === 'all';
  const today = todayIso();
  const data = await loadCockpit();

  const actions = summarizeActions(data.actions, today);
  const reviews = reviewsDue(data.documents, today);
  const complaints: ComplaintStatus[] = data.complaints
    .flatMap((c) => {
      // A report that no longer matches the schema is skipped here and flagged on the 8D screen.
      const report = EightDReportSchema.safeParse(c.report);
      return report.success
        ? [complaintStatus({ ...c, report: report.data }, today)]
        : [];
    })
    .sort(compareComplaints)
    .slice(0, COMPLAINT_ROWS);
  const oldestOpen = data.openReports[0];
  const processNames = Object.fromEntries(
    processesByRisk(data.program?.request.processes ?? []).map((p) => [
      p.id,
      p.name,
    ]),
  );
  const heatmap = data.program
    ? heatmapByChapter(coverageHeatmap(data.program.program, processNames))
    : null;
  const overdueReviews = reviews.filter((r) => r.daysLeft < 0).length;

  return (
    <>
      <PageHeader
        title="Quality cockpit"
        description={[process.env.QMS_COMPANY_NAME, formatDate(today)]
          .filter(Boolean)
          .join(', ')}
      >
        <NewEightDDialog today={today} />
      </PageHeader>
      <PageBody>
        <div className="flex flex-col gap-4 pb-8">
          <KpiStrip
            items={[
              {
                label: 'Open actions',
                value: actions.open,
                detail: `${actions.overdue} overdue`,
                alert: actions.overdue > 0,
                href: '#open-actions',
              },
              {
                label: 'Open AP High actions',
                value: actions.byPriority.H.open,
                detail: `${actions.byPriority.H.overdue} overdue`,
                alert: actions.byPriority.H.overdue > 0,
                href: '#open-actions',
              },
              {
                label: 'Open 8D reports',
                value: data.openReports.length,
                detail: oldestOpen
                  ? `oldest ${daysBetween(oldestOpen.received_on, today)} d`
                  : 'none open',
                href: pathsConfig.app.eightD,
              },
              {
                label: 'Document reviews overdue or due in 30 d',
                value: reviews.length,
                detail: `${overdueReviews} overdue`,
                alert: overdueReviews > 0,
                href: '#reviews',
              },
            ]}
          />

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
            <div className="flex flex-col gap-4 xl:col-span-8">
              <div id="open-actions">
                <Panel
                  title="Open actions"
                  description="Overdue first, most overdue at the top; then highest Action Priority and due date. AP is computed from S, O and D, never by the model."
                >
                  <OpenActionsTable
                    actions={actions.list}
                    today={today}
                    limit={showAllActions ? null : ACTION_ROWS}
                    showAllHref="?actions=all#open-actions"
                    showFewerHref="?#open-actions"
                  />
                </Panel>
              </div>
              <Panel
                title="Audit coverage"
                description={
                  data.program
                    ? `${programmeName(data.program.title)}: planned audits per chapter and process. Open the programme for clause-level detail.`
                    : undefined
                }
                href={pathsConfig.app.audit}
                hrefLabel="Audit programme"
              >
                {heatmap ? (
                  <CoverageHeatmapView
                    map={heatmap.map}
                    programTitle={data.program!.title}
                    rows={{
                      header: 'Chapter',
                      label: (c) => `${c} ${CHAPTER_TITLE[c] ?? ''}`.trim(),
                      uncoveredNote: (c) =>
                        `${heatmap.uncoveredCount[c]} of ${heatmap.clauseCount[c]} clauses not covered`,
                    }}
                  />
                ) : (
                  <CoverageHeatmapView
                    map={{
                      clauses: [],
                      processes: [],
                      cells: {},
                      uncovered: [],
                      maxAudits: 0,
                    }}
                    programTitle=""
                  />
                )}
              </Panel>
            </div>
            <div className="flex flex-col gap-4 xl:col-span-4">
              <Panel
                title="Open actions by owner"
                description="Most overdue first."
              >
                <ActionsByOwner owners={actionsByOwner(actions.list, today)} />
              </Panel>
              <Panel
                title="Customer complaints"
                href={pathsConfig.app.eightD}
                hrefLabel="All 8D reports"
              >
                <ComplaintList
                  items={complaints}
                  href={(id) => `${pathsConfig.app.eightD}/${id}`}
                />
              </Panel>
              <div id="reviews">
                <Panel
                  title="Document reviews due"
                  description="Overdue and due within 30 days"
                  {...(data.isAdmin
                    ? {
                        href: pathsConfig.app.adminDocuments,
                        hrefLabel: 'Documents',
                      }
                    : {})}
                >
                  <ReviewsDueList items={reviews} />
                </Panel>
              </div>
            </div>
          </div>
        </div>
      </PageBody>
    </>
  );
}
