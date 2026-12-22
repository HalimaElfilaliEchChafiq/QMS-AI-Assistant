import Link from 'next/link';

import { EightDReportSchema } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';
import { cn } from '@kit/ui/utils';

import { formatDate, todayIso } from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import { StatusPill } from '~/components/quality/pills';
import pathsConfig from '~/config/paths.config';
import { complaintStatus } from '~/lib/cockpit';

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

  const rows = (data ?? []).map((r) => {
    const parsed = EightDReportSchema.safeParse(r.report);
    return {
      ...r,
      complaintRef: parsed.success ? parsed.data.complaint.reference : null,
      status: parsed.success
        ? complaintStatus({ ...r, report: parsed.data }, today)
        : null,
    };
  });
  const open = rows.filter((r) => r.status && !r.status.closed).length;

  return (
    <>
      <PageHeader
        title="8D reports"
        description="Customer complaints worked through the eight disciplines, from team to closure."
      >
        <NewEightDDialog today={today} />
      </PageHeader>
      <PageBody>
        <Panel
          title={`${rows.length} report${rows.length === 1 ? '' : 's'}, ${open} open`}
          className="mb-8"
        >
          {rows.length === 0 ? (
            <PanelEmpty>
              No 8D report yet. Open one when a customer complaint arrives.
            </PanelEmpty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left text-xs">
                    <th scope="col" className="py-2 pr-4 pl-4 font-medium">
                      8D
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Complaint
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Customer
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Part
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Received
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Disciplines done
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className="hover:bg-surface-sunken border-b last:border-b-0"
                    >
                      <td className="py-2.5 pr-4 pl-4 whitespace-nowrap">
                        <Link
                          href={`${pathsConfig.app.eightD}/${r.id}`}
                          className="text-primary font-mono text-sm font-medium hover:underline focus-visible:underline"
                        >
                          {r.reference}
                        </Link>
                        {r.complaintRef && r.complaintRef !== r.reference ? (
                          <div
                            className="text-muted-foreground font-mono text-xs"
                            title="Customer complaint number"
                          >
                            {r.complaintRef}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-4">{r.title}</td>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        {r.customer}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        {r.part}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap tabular-nums">
                        {formatDate(r.received_on)}
                      </td>
                      <td className="py-2.5 pr-4">
                        {r.status ? (
                          <span className="flex items-center gap-2">
                            <span className="flex gap-0.5" aria-hidden>
                              {Array.from({ length: 8 }, (_, i) => (
                                <span
                                  key={i}
                                  className={cn(
                                    'h-2 w-3 rounded-sm',
                                    i < r.status!.completedSteps
                                      ? r.status!.closed
                                        ? 'bg-success'
                                        : 'bg-foreground/70'
                                      : 'bg-border',
                                  )}
                                />
                              ))}
                            </span>
                            <span className="text-muted-foreground text-xs tabular-nums">
                              {r.status.completedSteps} of 8
                            </span>
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        {!r.status ? (
                          <StatusPill
                            tone="danger"
                            className="h-6 px-2 text-sm"
                          >
                            Needs review: invalid report data
                          </StatusPill>
                        ) : r.status.closed ? (
                          <StatusPill
                            tone="success"
                            className="h-6 px-2 text-sm"
                          >
                            Closed after {r.status.ageDays} d
                          </StatusPill>
                        ) : (
                          <span className="flex items-center gap-2">
                            <StatusPill
                              tone="info"
                              className="h-6 px-2 text-sm"
                            >
                              At {r.status.currentStep}
                            </StatusPill>
                            <span className="text-muted-foreground text-sm tabular-nums">
                              open {r.status.ageDays} d
                            </span>
                          </span>
                        )}
                      </td>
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
