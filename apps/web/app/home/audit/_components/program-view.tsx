import { Check, TriangleAlert } from 'lucide-react';

import {
  type AuditProgram,
  type AuditProgramRequest,
  AuditProgramRequestSchema,
  isIndependent,
  isQualified,
} from '@kit/quality/audit-program';
import { cn } from '@kit/ui/utils';

import { formatMonth, formatMonthShort } from '~/components/quality/format';
import { Panel, PanelEmpty } from '~/components/quality/panel';
import { Tag, humanise } from '~/components/quality/pills';
import { processesByRisk } from '~/lib/cockpit';

/** Months grouped by year, for the two-row calendar header. */
function yearGroups(months: string[]): { year: string; span: number }[] {
  const groups: { year: string; span: number }[] = [];
  for (const m of months) {
    const year = m.slice(0, 4);
    const last = groups.at(-1);
    if (last?.year === year) last.span += 1;
    else groups.push({ year, span: 1 });
  }
  return groups;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function ProgramSummary({
  program,
  request,
}: {
  program: AuditProgram;
  request: AuditProgramRequest;
}) {
  const covered =
    program.coverage.clauses.length - program.coverage.uncovered.length;
  const unassigned = program.audits.filter((a) => a.auditorId === null).length;
  const items = [
    {
      label: 'Audits planned',
      value: String(program.audits.length),
      note: `${program.months.length} months from ${formatMonth(program.months[0]!)}`,
    },
    {
      label: 'Processes',
      value: String(request.processes.length),
      note: auditorNote(request),
    },
    {
      label: 'Clauses covered',
      value: `${covered} / ${program.coverage.clauses.length}`,
      note: program.coverage.uncovered.length
        ? `${program.coverage.uncovered.length} not in any process`
        : 'Every clause in scope',
    },
    {
      label: 'Audits with an auditor',
      value: `${program.audits.length - unassigned} / ${program.audits.length}`,
      note: unassigned
        ? `${unassigned} without an independent, qualified auditor`
        : 'Independent and qualified for each audit',
      warn: unassigned > 0,
    },
  ];
  return (
    <dl className="bg-surface grid grid-cols-2 divide-x divide-y rounded-md border lg:grid-cols-4 lg:divide-y-0">
      {items.map((item) => (
        <div key={item.label} className="px-4 py-3">
          <dt className="text-muted-foreground text-xs font-medium">
            {item.label}
          </dt>
          <dd
            className={cn(
              'mt-1 text-xl font-semibold tabular-nums',
              item.warn && 'text-warning',
            )}
          >
            {item.value}
          </dd>
          <dd className="text-muted-foreground mt-0.5 text-xs">{item.note}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProgramIssues({ program }: { program: AuditProgram }) {
  if (program.issues.length === 0) return null;
  return (
    <Panel
      title={`${program.issues.length} planning issue${program.issues.length === 1 ? '' : 's'}`}
      description="What the planner could not satisfy. Fix the scope or the auditor pool and plan again."
    >
      <ul className="divide-y">
        {program.issues.map((issue, i) => (
          <li key={i} className="flex items-start gap-2 px-4 py-2 text-sm">
            <TriangleAlert
              className="text-warning mt-0.5 h-4 w-4 shrink-0"
              aria-hidden
            />
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** "4 auditors, 3 qualified for IATF 16949": only qualified auditors are scheduled. */
function auditorNote(request: AuditProgramRequest): string {
  const all = request.auditors.length;
  const qualified = request.auditors.filter((a) =>
    isQualified(a, request.standard),
  ).length;
  const noun = `auditor${all === 1 ? '' : 's'}`;
  return qualified === all
    ? `${all} ${noun}`
    : `${all} ${noun}, ${qualified} qualified for ${standardLabel(request.standard)}`;
}

/** Processes by month: who audits what and when; past months are muted, the current month is marked. */
export function ProgramCalendar({
  program,
  request,
  currentMonth,
}: {
  program: AuditProgram;
  request: AuditProgramRequest;
  currentMonth: string;
}) {
  const auditors = new Map(request.auditors.map((a) => [a.id, a]));
  const byCell = new Map(
    program.audits.map((a) => [`${a.processId}|${a.month}`, a]),
  );
  const unassigned = program.audits.some((a) => a.auditorId === null);
  const anyPast = program.months.some((m) => m < currentMonth);
  return (
    <Panel
      title="Calendar"
      description="Auditor initials per process and month. Owners never audit their own process or department."
    >
      <div className="overflow-x-auto px-4 py-3">
        <table className="w-full min-w-[56rem] table-fixed border-separate border-spacing-0.5 text-xs">
          <caption className="sr-only">
            Planned audits per process and month, with the assigned auditor.
          </caption>
          <colgroup>
            <col className="w-48" />
            <col className="w-24" />
            {program.months.map((m) => (
              <col key={m} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <td colSpan={2} />
              {yearGroups(program.months).map((g) => (
                <th
                  key={g.year}
                  scope="colgroup"
                  colSpan={g.span}
                  className="text-muted-foreground border-b pb-0.5 text-left font-medium tabular-nums"
                >
                  {g.year}
                </th>
              ))}
            </tr>
            <tr>
              <th
                scope="col"
                className="text-muted-foreground pt-1 pb-1 text-left font-medium"
              >
                Process
              </th>
              <th
                scope="col"
                className="text-muted-foreground pt-1 pb-1 text-left font-medium"
              >
                Risk
              </th>
              {program.months.map((m) => (
                <th
                  key={m}
                  scope="col"
                  aria-current={m === currentMonth ? 'date' : undefined}
                  className={cn(
                    'pt-1 pb-1 text-center font-medium',
                    m === currentMonth
                      ? 'text-foreground font-semibold'
                      : 'text-muted-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block px-1 pb-0.5',
                      m === currentMonth && 'border-foreground border-b-2',
                    )}
                  >
                    {formatMonthShort(m)}
                  </span>
                  {m === currentMonth ? (
                    <span className="sr-only"> (current month)</span>
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {processesByRisk(request.processes).map((p) => (
              <tr key={p.id}>
                <th
                  scope="row"
                  className="truncate pr-2 text-left text-sm font-medium"
                  title={p.name}
                >
                  {p.name}
                </th>
                <td className="pr-2">
                  {/* Risk is a plain tag: the bar glyph means criticality or clearance. */}
                  <Tag>{humanise(p.risk)}</Tag>
                </td>
                {program.months.map((m) => {
                  const audit = byCell.get(`${p.id}|${m}`);
                  if (!audit)
                    return (
                      <td
                        key={m}
                        className="border-border/60 h-8 rounded-sm border border-dashed"
                      />
                    );
                  const auditor = audit.auditorId
                    ? auditors.get(audit.auditorId)
                    : undefined;
                  const past = m < currentMonth;
                  return (
                    <td key={m} className="p-0">
                      <a
                        href={`#${audit.id}`}
                        className={cn(
                          'focus-visible:ring-ring flex h-8 items-center justify-center rounded-sm border text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none',
                          !auditor
                            ? 'border-warning/40 bg-warning-subtle text-warning'
                            : past
                              ? 'bg-surface text-muted-foreground border-dashed'
                              : 'bg-seq-1 text-foreground hover:bg-seq-2 border-transparent',
                        )}
                        title={`${p.name}, ${formatMonth(m)}: ${auditor ? auditor.name : 'no auditor available'}, ${audit.clauses.length} clauses`}
                      >
                        {auditor ? initials(auditor.name) : '?'}
                      </a>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="flex items-center gap-1.5">
            <span
              className="bg-seq-1 inline-block h-3 w-4 rounded-sm"
              aria-hidden
            />{' '}
            planned, auditor assigned
          </span>
          {anyPast ? (
            <span className="flex items-center gap-1.5">
              <span
                className="bg-surface inline-block h-3 w-4 rounded-sm border border-dashed"
                aria-hidden
              />{' '}
              month passed
            </span>
          ) : null}
          {unassigned ? (
            <span className="flex items-center gap-1.5">
              <span
                className="border-warning/40 bg-warning-subtle inline-block h-3 w-4 rounded-sm border"
                aria-hidden
              />{' '}
              no auditor available
            </span>
          ) : null}
          <span className="flex items-center gap-1.5">
            <span
              className="border-border/60 inline-block h-3 w-4 rounded-sm border border-dashed"
              aria-hidden
            />{' '}
            no audit
          </span>
          <span className="ml-auto flex flex-wrap gap-x-3">
            {request.auditors
              .filter((a) => program.audits.some((x) => x.auditorId === a.id))
              .map((a) => (
                <span key={a.id}>
                  <span className="text-foreground font-medium">
                    {initials(a.name)}
                  </span>{' '}
                  {a.name}
                </span>
              ))}
          </span>
        </p>
      </div>
    </Panel>
  );
}

function standardLabel(standard: string): string {
  return standard === 'IATF16949' ? 'IATF 16949' : 'ISO 9001';
}

export function AuditorLoad({
  program,
  request,
}: {
  program: AuditProgram;
  request: AuditProgramRequest;
}) {
  const parsed = AuditProgramRequestSchema.parse(request);
  return (
    <Panel
      title="Auditors"
      description="Planned audits and the monthly limit of each auditor."
    >
      <table className="w-full table-fixed text-sm">
        <colgroup>
          <col className="w-56" />
          <col className="w-44" />
          <col />
          <col className="w-24" />
          <col className="w-32" />
        </colgroup>
        <thead>
          <tr className="text-muted-foreground border-b text-left text-xs">
            <th scope="col" className="py-2 pr-4 pl-4 font-medium">
              Auditor
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Department
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Qualified for
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">
              Audits
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">
              Max per month
            </th>
          </tr>
        </thead>
        <tbody>
          {parsed.auditors.map((a) => (
            <tr key={a.id} className="border-b last:border-b-0">
              <td className="py-2 pr-4 pl-4 font-medium">{a.name}</td>
              <td className="py-2 pr-4">{a.department}</td>
              <td className="py-2 pr-4">
                {a.standards.map(standardLabel).join(', ')}
                {!isQualified(a, parsed.standard) ? (
                  <span className="text-muted-foreground block text-xs">
                    Not qualified for {standardLabel(parsed.standard)}, so not
                    scheduled
                  </span>
                ) : null}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">
                {program.audits.filter((x) => x.auditorId === a.id).length}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">
                {isQualified(a, parsed.standard) ? (
                  a.maxAuditsPerMonth
                ) : (
                  <>
                    <span aria-hidden="true">{'\u2013'}</span>
                    <span className="sr-only">Not scheduled</span>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

/** Every audit with its auditor, independence and the checklist of evidence questions per clause. */
export function AuditList({
  program,
  request,
}: {
  program: AuditProgram;
  request: AuditProgramRequest;
}) {
  const processes = new Map(request.processes.map((p) => [p.id, p]));
  const auditors = new Map(request.auditors.map((a) => [a.id, a]));
  if (program.audits.length === 0)
    return (
      <PanelEmpty>
        The planner scheduled no audit. Check the processes and their clauses.
      </PanelEmpty>
    );
  return (
    <Panel
      title="Audits and checklists"
      description="Open an audit for its evidence questions, one per clause."
    >
      <ul className="divide-y">
        {program.audits.map((audit) => {
          const process = processes.get(audit.processId)!;
          const auditor = audit.auditorId
            ? auditors.get(audit.auditorId)
            : undefined;
          const independent = auditor ? isIndependent(auditor, process) : false;
          return (
            <li key={audit.id} id={audit.id} className="scroll-mt-4">
              <details className="group">
                <summary className="hover:bg-surface-sunken focus-visible:bg-surface-sunken grid cursor-pointer grid-cols-[6rem_1fr_auto] items-center gap-4 px-4 py-2.5 text-sm focus-visible:outline-none sm:grid-cols-[6rem_14rem_1fr_auto]">
                  <span className="tabular-nums">
                    {formatMonth(audit.month)}
                  </span>
                  <span className="font-medium">{process.name}</span>
                  <span className="text-muted-foreground hidden truncate sm:block">
                    {auditor ? (
                      <>
                        {auditor.name}
                        {independent ? (
                          <span className="text-success ml-2 inline-flex items-center gap-1 text-xs">
                            <Check className="h-3 w-3" aria-hidden />
                            independent
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-warning">No auditor available</span>
                    )}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {audit.clauses.length} clauses
                  </span>
                </summary>
                <table className="mb-2 ml-4 w-[calc(100%-2rem)] text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-b text-left text-xs">
                      <th scope="col" className="w-24 py-1.5 pr-4 font-medium">
                        Clause
                      </th>
                      <th scope="col" className="w-64 py-1.5 pr-4 font-medium">
                        Requirement
                      </th>
                      <th scope="col" className="py-1.5 font-medium">
                        Evidence question
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.checklist.map((item, i) => (
                      // A clause can carry several evidence questions, so the position is part of the key.
                      <tr
                        key={`${item.standard}-${item.clause}-${i}`}
                        className="border-b align-top last:border-b-0"
                      >
                        <td className="py-1.5 pr-4 text-xs tabular-nums">
                          {item.clause}
                        </td>
                        <td className="py-1.5 pr-4">{item.title}</td>
                        <td className="py-1.5">{item.question}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
