import Link from 'next/link';

import { z } from 'zod';

import { type AuditProgram, type AuditProgramRequest, AuditProgramRequestSchema } from '@kit/quality/audit-program';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';
import { cn } from '@kit/ui/utils';

import { CoverageHeatmapView } from '~/home/_components/cockpit/cockpit-sections';
import { formatDate, formatMonth, todayIso } from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import pathsConfig from '~/config/paths.config';
import { type ProgramForm, requestToForm } from '~/lib/audit-forms';
import { coverageHeatmap } from '~/lib/cockpit';

import { PlanProgramDialog } from './_components/plan-program-dialog';
import { AuditList, AuditorLoad, ProgramCalendar, ProgramIssues, ProgramSummary } from './_components/program-view';

export const metadata = { title: 'Audit programme' };

/** Starting point when no programme exists yet: one process and one auditor to edit. */
function blankForm(): ProgramForm {
  return {
    title: 'Internal audit programme',
    standard: 'ISO9001',
    startMonth: todayIso().slice(0, 7),
    months: 12,
    processes: [{ name: '', department: '', owner: '', risk: 'medium', clauses: '' }],
    auditors: [{ name: '', department: '', standards: ['ISO9001'], maxAuditsPerMonth: 2 }],
  };
}

export default async function AuditProgramPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const { data, error } = await getSupabaseServerClient()
    .from('audit_programs')
    .select('id, title, standard, request, program, created_at')
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Could not load audit programmes: ${error.message}`);

  const programs = data ?? [];
  const selectedId = id && z.string().uuid().safeParse(id).success ? id : programs[0]?.id;
  const selected = programs.find((p) => p.id === selectedId) ?? programs[0];
  const request = selected ? AuditProgramRequestSchema.safeParse(selected.request) : null;
  const program = selected?.program as AuditProgram | undefined;

  return (
    <>
      <PageHeader
        title="Audit programme"
        description={selected ? `${selected.title}, planned ${formatDate(String(selected.created_at).slice(0, 10))}` : 'Risk-based internal audits with independent auditors and clause checklists.'}
      >
        <div className="flex items-center gap-2">
          <Link href={`${pathsConfig.app.audit}/checklists`} className="text-muted-foreground hover:text-foreground text-sm hover:underline focus-visible:underline">
            Procedure checklists
          </Link>
          <PlanProgramDialog initial={selected && request?.success ? requestToForm(selected.request as AuditProgramRequest, `${selected.title} (re-plan)`) : blankForm()} />
        </div>
      </PageHeader>
      <PageBody>
        {!selected || !program || !request?.success ? (
          <Panel title="No programme yet" className="mb-8">
            <PanelEmpty>Plan a programme: list the processes with their clauses and risk, and the auditors with their qualifications.</PanelEmpty>
          </Panel>
        ) : (
          <div className="mb-8 flex flex-col gap-4">
            <ProgramSummary program={program} request={selected.request as AuditProgramRequest} />
            <ProgramIssues program={program} />
            <ProgramCalendar program={program} request={selected.request as AuditProgramRequest} />
            <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
              <Panel title="Clause coverage" description="Planned audits per clause and process over the cycle.">
                <CoverageHeatmapView
                  map={coverageHeatmap(program, Object.fromEntries(request.data.processes.map((p) => [p.id, p.name])))}
                  programTitle={selected.title}
                />
              </Panel>
              <div className="flex flex-col gap-4">
                <AuditorLoad program={program} request={selected.request as AuditProgramRequest} />
                {programs.length > 1 ? (
                  <Panel title="Saved programmes">
                    <ul className="divide-y">
                      {programs.map((p) => (
                        <li key={p.id}>
                          <Link
                            href={`${pathsConfig.app.audit}?id=${p.id}`}
                            aria-current={p.id === selected.id ? 'page' : undefined}
                            className={cn('hover:bg-surface-sunken flex items-baseline justify-between gap-4 px-4 py-2 text-sm', p.id === selected.id && 'bg-surface-sunken font-medium')}
                          >
                            <span className="truncate">{p.title}</span>
                            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{formatMonth(String(p.created_at).slice(0, 7))}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                ) : null}
              </div>
            </div>
            <AuditList program={program} request={selected.request as AuditProgramRequest} />
          </div>
        )}
      </PageBody>
    </>
  );
}
