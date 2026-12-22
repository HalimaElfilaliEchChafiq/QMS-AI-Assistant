-- Quality workspace: the records behind the Quality cockpit.
--   * quality_actions: corrective and preventive actions (from PFMEA rows,
--     8D containment and corrective actions, audit findings), with the AIAG-VDA
--     Action Priority when the action comes from a PFMEA row.
--   * eight_d_reports: customer complaints worked through D1-D8; the report body
--     is validated in the application (EightDReportSchema in @kit/quality).
--   * audit_programs: saved audit programmes (request and generated programme),
--     the source of the clause x process coverage heat-map.
--   * documents.review_due: next periodic review date of a controlled document.
-- These records hold titles, statuses and dates, not document content, so every
-- signed-in user may read them; a row can be changed by its creator or an admin.

alter table public.documents add column if not exists review_due date;
comment on column public.documents.review_due is 'Next periodic review date of the controlled document';

create type public.action_status as enum ('open', 'in_progress', 'done');
create type public.action_source as enum ('pfmea', '8d', 'audit');

create table if not exists public.quality_actions (
    id              uuid primary key default extensions.uuid_generate_v4(),
    title           text not null check (char_length(title) between 3 and 300),
    process         text not null check (char_length(process) between 1 and 120),
    source          public.action_source not null,
    -- Reference of the originating record, for example a PFMEA row or "8D-2026-014 D5".
    source_ref      text check (char_length(source_ref) <= 120),
    action_priority text check (action_priority in ('H', 'M', 'L')),
    owner_name      text not null check (char_length(owner_name) between 1 and 120),
    due_date        date not null,
    status          public.action_status not null default 'open',
    completed_on    date,
    created_by      uuid not null default auth.uid() references auth.users(id) on delete cascade,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    -- Only PFMEA actions carry an Action Priority, computed by @kit/quality.
    constraint quality_actions_ap_only_for_pfmea check (action_priority is null or source = 'pfmea'),
    constraint quality_actions_completed_when_done check ((status = 'done') = (completed_on is not null))
);
create index if not exists quality_actions_open_idx on public.quality_actions (status, due_date) where status <> 'done';

create table if not exists public.eight_d_reports (
    id          uuid primary key default extensions.uuid_generate_v4(),
    reference   text not null unique check (char_length(reference) between 3 and 40),
    title       text not null check (char_length(title) between 3 and 200),
    customer    text not null check (char_length(customer) between 1 and 120),
    part        text not null check (char_length(part) between 1 and 120),
    received_on date not null,
    report      jsonb not null default '{}'::jsonb check (jsonb_typeof(report) = 'object'),
    closed_on   date,
    created_by  uuid not null default auth.uid() references auth.users(id) on delete cascade,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create index if not exists eight_d_reports_received_idx on public.eight_d_reports (received_on desc);

create table if not exists public.audit_programs (
    id          uuid primary key default extensions.uuid_generate_v4(),
    title       text not null check (char_length(title) between 3 and 200),
    standard    text not null check (standard in ('ISO9001', 'IATF16949')),
    request     jsonb not null check (jsonb_typeof(request) = 'object'),
    program     jsonb not null check (jsonb_typeof(program) = 'object'),
    created_by  uuid not null default auth.uid() references auth.users(id) on delete cascade,
    created_at  timestamptz not null default now()
);
create index if not exists audit_programs_created_idx on public.audit_programs (created_at desc);

-- updated_at maintenance.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

create trigger quality_actions_touch before update on public.quality_actions
    for each row execute function public.touch_updated_at();
create trigger eight_d_reports_touch before update on public.eight_d_reports
    for each row execute function public.touch_updated_at();

-- created_by is set by the database and never changes.
create or replace function public.keep_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.created_by := old.created_by;
    return new;
end;
$$;

create trigger quality_actions_keep_creator before update on public.quality_actions
    for each row execute function public.keep_created_by();
create trigger eight_d_reports_keep_creator before update on public.eight_d_reports
    for each row execute function public.keep_created_by();

-- Privileges: no anonymous access; signed-in users read and write through RLS.
revoke all on table public.quality_actions, public.eight_d_reports, public.audit_programs from anon, authenticated;
grant select, insert, update, delete on table public.quality_actions, public.eight_d_reports to authenticated;
grant select, insert, delete on table public.audit_programs to authenticated;
grant all on table public.quality_actions, public.eight_d_reports, public.audit_programs to service_role;

alter table public.quality_actions enable row level security;
alter table public.eight_d_reports enable row level security;
alter table public.audit_programs enable row level security;

create policy quality_actions_read on public.quality_actions for select to authenticated using (true);
create policy quality_actions_insert on public.quality_actions for insert to authenticated
    with check (created_by = auth.uid());
create policy quality_actions_update on public.quality_actions for update to authenticated
    using (created_by = auth.uid() or public.current_user_role() = 'admin')
    with check (created_by = auth.uid() or public.current_user_role() = 'admin');
create policy quality_actions_delete on public.quality_actions for delete to authenticated
    using (created_by = auth.uid() or public.current_user_role() = 'admin');

create policy eight_d_reports_read on public.eight_d_reports for select to authenticated using (true);
create policy eight_d_reports_insert on public.eight_d_reports for insert to authenticated
    with check (created_by = auth.uid());
create policy eight_d_reports_update on public.eight_d_reports for update to authenticated
    using (created_by = auth.uid() or public.current_user_role() = 'admin')
    with check (created_by = auth.uid() or public.current_user_role() = 'admin');
create policy eight_d_reports_delete on public.eight_d_reports for delete to authenticated
    using (created_by = auth.uid() or public.current_user_role() = 'admin');

create policy audit_programs_read on public.audit_programs for select to authenticated using (true);
create policy audit_programs_insert on public.audit_programs for insert to authenticated
    with check (created_by = auth.uid());
create policy audit_programs_delete on public.audit_programs for delete to authenticated
    using (created_by = auth.uid() or public.current_user_role() = 'admin');
