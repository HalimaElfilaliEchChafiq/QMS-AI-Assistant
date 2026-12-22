-- Quality actions cite what they came from by identity, not by position, and
-- follow the clearance of an 8D report they were raised by.
--
--   1. Every PFMEA row carries a stable `id`. An action cited a row by its
--      1-based position (`pfmea_row`), which pointed at a different row as soon
--      as a row above it was deleted or the rows were reordered. It now cites
--      `pfmea_row_id`; the server keeps row ids across saves.
--   2. An action raised by an 8D report points at that report
--      (`eight_d_report_id`). The report is read under the clearance of the
--      documents it was drafted from (migration 20261222001000); its actions
--      quote its content (titles, causes), so they follow the same rule.

-- 1. Stable PFMEA row ids --------------------------------------------------
update public.pfmea_reports r
set rows = coalesce((
    select jsonb_agg(
               case when elem ? 'id' then elem
                    else elem || jsonb_build_object('id', gen_random_uuid()::text) end
               order by ord)
    from jsonb_array_elements(r.rows) with ordinality as t(elem, ord)
), '[]'::jsonb)
where jsonb_typeof(r.rows) = 'array'
  and exists (select 1 from jsonb_array_elements(r.rows) e where not e ? 'id');

alter table public.quality_actions add column if not exists pfmea_row_id text;
update public.quality_actions a
set pfmea_row_id = r.rows -> (a.pfmea_row - 1) ->> 'id'
from public.pfmea_reports r
where r.id = a.pfmea_report_id and a.pfmea_row is not null and a.pfmea_row_id is null;

alter table public.quality_actions drop constraint if exists quality_actions_pfmea_link;
alter table public.quality_actions drop column if exists pfmea_row;
alter table public.quality_actions add constraint quality_actions_pfmea_link
    check ((pfmea_report_id is null and pfmea_row_id is null)
           or (source = 'pfmea' and pfmea_row_id is not null));
comment on column public.quality_actions.pfmea_row_id is
    'The `id` of the PFMEA row the action was raised on; it survives rows being added, deleted or reordered';

-- 2. Actions raised by an 8D report follow its clearance --------------------
alter table public.quality_actions
    add column if not exists eight_d_report_id uuid
        references public.eight_d_reports(id) on delete set null;
update public.quality_actions a
set eight_d_report_id = e.id
from public.eight_d_reports e
where a.source = '8d' and a.eight_d_report_id is null
  and e.reference = split_part(a.source_ref, ' ', 1);
create index if not exists quality_actions_eight_d_idx
    on public.quality_actions (eight_d_report_id) where eight_d_report_id is not null;
comment on column public.quality_actions.eight_d_report_id is
    'The 8D report that raised the action; the action is read only by those who can read the report';

-- The subquery on eight_d_reports runs under that table's own read policy.
drop policy if exists quality_actions_read on public.quality_actions;
create policy quality_actions_read on public.quality_actions for select to authenticated
    using (
        eight_d_report_id is null
        or created_by = (select auth.uid())
        or exists (select 1 from public.eight_d_reports e where e.id = eight_d_report_id)
    );

-- Open actions with the Action Priority of the row they cite. Security
-- definer because a user may not read a PFMEA someone else created; only the
-- H/M/L letter and the current position of the cited row leave the report,
-- never its content. The definer bypasses RLS, so the 8D clearance rule of
-- the read policy above is repeated here.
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
    select a.id, a.title, a.process, a.source,
           -- The reference names the row's current position, which moves when rows above it change.
           case when a.pfmea_row_id is null then a.source_ref
                when cited.ord is null then regexp_replace(a.source_ref, 'row [0-9]+$', 'row removed')
                else regexp_replace(a.source_ref, 'row [0-9]+$', 'row ' || cited.ord) end,
           case when cited.elem ->> 'actionPriority' in ('H', 'M', 'L')
                then cited.elem ->> 'actionPriority' end,
           a.owner_name, a.due_date, a.status
    from public.quality_actions a
    left join public.pfmea_reports r on r.id = a.pfmea_report_id
    left join lateral (
        select t.elem, t.ord
        from jsonb_array_elements(case when jsonb_typeof(r.rows) = 'array' then r.rows else '[]'::jsonb end)
             with ordinality as t(elem, ord)
        where t.elem ->> 'id' = a.pfmea_row_id
        limit 1
    ) cited on true
    left join public.eight_d_reports e on e.id = a.eight_d_report_id
    where a.status <> 'done'
      and (
          a.eight_d_report_id is null
          or public.current_user_role() = 'admin'
          or a.created_by = (select auth.uid())
          or e.created_by = (select auth.uid())
          or public.criticality_order(public.current_user_criticality())
              >= public.criticality_order(e.criticality)
      )
    order by a.due_date;
$$;
revoke all on function public.open_quality_actions() from public, anon;
grant execute on function public.open_quality_actions() to authenticated, service_role;
