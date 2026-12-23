import Link from 'next/link';

import { ListChecks } from 'lucide-react';
import { z } from 'zod';

import {
  type AuditProgram,
  type AuditProgramRequest,
  AuditProgramRequestSchema,
} from '@kit/quality/audit-program';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { Button } from '@kit/ui/button';
import { PageBody, PageHeader } from '@kit/ui/page';
import { cn } from '@kit/ui/utils';

import {
  formatDate,
  formatMonth,
  programmeName,
  todayIso,
} from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import pathsConfig from '~/config/paths.config';
import { CoverageHeatmapView } from '~/home/_components/cockpit/cockpit-sections';
import { type ProgramForm, requestToForm } from '~/lib/audit-forms';
import { coverageHeatmap, processesByRisk } from '~/lib/cockpit';

import { PlanProgramDialog } from './_components/plan-program-dialog';
import {
  AuditList,
  AuditorLoad,
  ProgramCalendar,
  ProgramIssues,
  ProgramSummary,
} from './_components/program-view';

export const metadata = { title: 'Audit programme' };

/** Starting point when no programme exists yet: one process and one auditor to edit. */
function blankForm(): ProgramForm {
  return {
    title: 'Internal audit programme',
    standard: 'ISO9001',
    startMonth: todayIso().slice(0, 7),
    months: 12,
    processes: [
      { name: '', department: '', owner: '', risk: 'medium', clauses: '' },
    ],
    auditors: [
      {
        name: '',
        department: '',
        standards: ['ISO9001'],
        maxAuditsPerMonth: 2,
      },
    ],
  };
}

export default async function AuditProgramPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  const client = getSupabaseServerClient();
  // The list needs titles only; the request and plan JSON is loaded for the selected programme alone.
  const { data, error } = await client
    .from('audit_programs')
    .select('id, title, created_at')
    .order('created_at', { ascending: false });
  if (error)
    throw new Error(`Could not load audit programmes: ${error.message}`);

  const programs = data ?? [];
  const wanted =
    id && z.string().uuid().safeParse(id).success
      ? programs.find((p) => p.id === id)
      : undefined;
  const selectedId = (wanted ?? programs[0])?.id;
  const { data: selected, error: selectedError } = selectedId
    ? await client
        .from('audit_programs')
        .select('id, title, request, program, created_at')
        .eq('id', selectedId)
        .maybeSingle()
    : { data: null, error: null };
  if (selectedError)
    throw new Error(
      `Could not load the audit programme: ${selectedError.message}`,
    );
  const request = selected
    ? AuditProgramRequestSchema.safeParse(selected.request)
    : null;
  const program = selected?.program as AuditProgram | undefined;

  return (
    <>
      <PageHeader
        title="Audit programme"
        description={
          selected
            ? programmeDescription(
                selected.title,
                program?.months ?? [],
                String(selected.created_at).slice(0, 10),
              )
            : 'Risk-based internal audits with independent auditors and clause checklists.'
        }
      >
        <div className="flex items-center gap-2">
          {/* With a programme in place, preparing an audit is the daily task, so
              the checklists are the primary action; re-planning never is. */}
          <Button
            asChild
            size="sm"
            variant={selected && request?.success ? 'default' : 'outline'}
          >
            <Link href={`${pathsConfig.app.audit}/checklists`}>
              <ListChecks className="mr-1.5 h-4 w-4" aria-hidden />
              Procedure checklists
            </Link>
          </Button>
          <PlanProgramDialog
            replan={Boolean(selected && request?.success)}
            initial={
              selected && request?.success
                ? requestToForm(
                    selected.request as AuditProgramRequest,
                    `${selected.title} (re-plan)`,
                  )
                : blankForm()
            }
          />
        </div>
      </PageHeader>
      <PageBody>
        {!selected || !program || !request?.success ? (
          <Panel title="No programme yet" className="mb-8">
            <PanelEmpty>
              Plan a programme: list the processes with their clauses and risk,
              and the auditors with their qualifications.
            </PanelEmpty>
          </Panel>
        ) : (
          <div className="mb-8 flex flex-col gap-4">
            <ProgramSummary
              program={program}
              request={selected.request as AuditProgramRequest}
            />
            <ProgramIssues program={program} />
            <ProgramCalendar
              program={program}
              request={selected.request as AuditProgramRequest}
              currentMonth={todayIso().slice(0, 7)}
            />
            <div
              className={cn(
                'grid items-start gap-4',
                programs.length > 1 && 'xl:grid-cols-[3fr_2fr]',
              )}
            >
              <AuditorLoad
                program={program}
                request={selected.request as AuditProgramRequest}
              />
              {programs.length > 1 ? (
                <Panel title="Saved programmes">
                  <ul className="divide-y">
                    {programs.map((p) => (
                      <li key={p.id}>
                        <Link
                          href={`${pathsConfig.app.audit}?id=${p.id}`}
                          aria-current={
                            p.id === selected.id ? 'page' : undefined
                          }
                          className={cn(
                            'hover:bg-surface-sunken flex items-baseline justify-between gap-4 px-4 py-2 text-sm',
                            p.id === selected.id &&
                              'bg-surface-sunken font-medium',
                          )}
                        >
                          <span className="truncate">{p.title}</span>
                          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                            {formatMonth(String(p.created_at).slice(0, 7))}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>
              ) : null}
            </div>
            <Panel
              title="Clause coverage"
              description="Planned audits per clause and process over the cycle."
            >
              <CoverageHeatmapView
                map={coverageHeatmap(
                  program,
                  Object.fromEntries(
                    processesByRisk(request.data.processes).map((p) => [
                      p.id,
                      p.name,
                    ]),
                  ),
                )}
                programTitle={selected.title}
              />
            </Panel>
            <AuditList
              program={program}
              request={selected.request as AuditProgramRequest}
            />
          </div>
        )}
      </PageBody>
    </>
  );
}

/** "IATF 16949 QMS audit programme, Dec 2026 to Nov 2027. Planned 22 Dec 2026." */
function programmeDescription(
  title: string,
  months: string[],
  plannedOn: string,
): string {
  // The span says more than the start month the stored title ends with.
  const name = programmeName(title);
  const first = months[0];
  const last = months.at(-1);
  const span =
    first && last ? `, ${formatMonth(first)} to ${formatMonth(last)}` : '';
  return `${name}${span}. Planned ${formatDate(plannedOn)}.`;
}
