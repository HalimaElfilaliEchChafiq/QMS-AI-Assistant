-- Quality records: clearance scope for 8D reports, retention when a user is
-- deleted, Action Priority read from the cited PFMEA row, and an audit trail
-- that only the server writes.
-- Independent review of phase 6, server side, findings 1, 2, 3 and 8
-- (docs/AUDIT.md).

-- 1. 8D reports can quote passages drafted from documents of any criticality
--    (the D4 root-cause draft searches with the author's clearance). A report
--    carries the highest criticality of the documents used to draft it, and a
--    reader sees it only with that clearance, like the documents themselves.
alter table public.eight_d_reports
    add column if not exists criticality public.criticality_level not null default 'low';
comment on column public.eight_d_reports.criticality is
    'Highest criticality of the documents used to draft the report; readers need this clearance';

drop policy if exists eight_d_reports_read on public.eight_d_reports;
create policy eight_d_reports_read on public.eight_d_reports for select to authenticated
    using (
        public.current_user_role() = 'admin'
        or created_by = (select auth.uid())
        or public.criticality_order(public.current_user_criticality())
            >= public.criticality_order(criticality)
    );

-- 2. Controlled quality records (IATF 16949 7.5.3) outlive the login of the
--    person who created them: deleting a user keeps the records and clears the
--    creator. The audit trail keeps its entries the same way.
-- created_by never changes, except to null when the creator is deleted (the
-- foreign key's ON DELETE SET NULL runs as an update through this trigger).
create or replace function public.keep_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.created_by is not null then
        new.created_by := old.created_by;
    end if;
    return new;
end;
$$;

alter table public.quality_actions alter column created_by drop not null;
alter table public.quality_actions drop constraint if exists quality_actions_created_by_fkey;
alter table public.quality_actions add constraint quality_actions_created_by_fkey
    foreign key (created_by) references auth.users(id) on delete set null;

alter table public.eight_d_reports alter column created_by drop not null;
alter table public.eight_d_reports drop constraint if exists eight_d_reports_created_by_fkey;
alter table public.eight_d_reports add constraint eight_d_reports_created_by_fkey
    foreign key (created_by) references auth.users(id) on delete set null;

alter table public.audit_programs alter column created_by drop not null;
alter table public.audit_programs drop constraint if exists audit_programs_created_by_fkey;
alter table public.audit_programs add constraint audit_programs_created_by_fkey
    foreign key (created_by) references auth.users(id) on delete set null;

alter table public.pfmea_reports alter column user_id drop not null;
alter table public.pfmea_reports drop constraint if exists pfmea_reports_user_id_fkey;
alter table public.pfmea_reports add constraint pfmea_reports_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete set null;

alter table public.audit_checklists alter column user_id drop not null;
alter table public.audit_checklists drop constraint if exists audit_checklists_user_id_fkey;
alter table public.audit_checklists add constraint audit_checklists_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete set null;

alter table public.audit_trail drop constraint if exists audit_trail_user_id_fkey;
alter table public.audit_trail add constraint audit_trail_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete set null;

-- 3. An action raised from a PFMEA row points at that row; its Action Priority
--    is read from the row, which the server recomputes on every save, so it
--    can never go stale. The stored copy is removed.
alter table public.quality_actions
    add column if not exists pfmea_report_id uuid references public.pfmea_reports(id) on delete set null,
    add column if not exists pfmea_row integer check (pfmea_row is null or pfmea_row >= 1);
alter table public.quality_actions drop constraint if exists quality_actions_ap_only_for_pfmea;
alter table public.quality_actions drop column if exists action_priority;
alter table public.quality_actions add constraint quality_actions_pfmea_link
    check ((pfmea_report_id is null and pfmea_row is null) or (source = 'pfmea' and pfmea_row is not null));
comment on table public.quality_actions is
    'Corrective and preventive actions. Written by the demo seed and the service role only; there is no user-facing write path yet (docs/AUDIT.md, open issues).';

-- Open actions with the Action Priority of the row they cite. Security
-- definer because a user may not read a PFMEA someone else created; only the
-- H/M/L letter of the cited row leaves the report, never its content.
create or replace function public.open_quality_actions()
returns table (
    id uuid,
    title text,
    process text,
    source public.action_source,
    source_ref text,
    action_priority text,
    owner_name text,
    due_date date,
    status public.action_status
)
language sql
stable
security definer
set search_path = ''
as $$
    select a.id, a.title, a.process, a.source, a.source_ref,
           case when r.rows -> (a.pfmea_row - 1) ->> 'actionPriority' in ('H', 'M', 'L')
                then r.rows -> (a.pfmea_row - 1) ->> 'actionPriority' end,
           a.owner_name, a.due_date, a.status
    from public.quality_actions a
    left join public.pfmea_reports r on r.id = a.pfmea_report_id
    where a.status <> 'done'
    order by a.due_date;
$$;
revoke all on function public.open_quality_actions() from public, anon;
grant execute on function public.open_quality_actions() to authenticated, service_role;

-- 4. Every audit-trail entry is written by a server route with the service
--    role (apps/web/lib/audit-trail.ts), so a user cannot forge entries.
drop policy if exists audit_trail_insert on public.audit_trail;
revoke insert, update, delete on table public.audit_trail from authenticated;
