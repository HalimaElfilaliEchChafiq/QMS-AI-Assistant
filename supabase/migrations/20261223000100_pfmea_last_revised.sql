-- A PFMEA is a living document: the list shows when each was last revised.
-- updated_at starts at created_at for existing reports and moves on every
-- change to the report's content, set by the database so clients cannot
-- backdate a revision.
alter table public.pfmea_reports
    add column if not exists updated_at timestamptz;

update public.pfmea_reports
set updated_at = coalesce(created_at, now())
where updated_at is null;

alter table public.pfmea_reports
    alter column updated_at set default now(),
    alter column updated_at set not null;

create or replace function public.pfmea_reports_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    -- Runs on every update: a write to updated_at alone is discarded.
    if old.process is distinct from new.process
        or old.product is distinct from new.product
        or old.rows is distinct from new.rows
        or old.invalid_rows is distinct from new.invalid_rows
        or old.defects is distinct from new.defects then
        new.updated_at := now();
    else
        new.updated_at := old.updated_at;
    end if;
    return new;
end;
$$;

drop trigger if exists pfmea_reports_touch_updated_at on public.pfmea_reports;
create trigger pfmea_reports_touch_updated_at
    before update on public.pfmea_reports
    for each row
    execute function public.pfmea_reports_touch_updated_at();

comment on column public.pfmea_reports.updated_at is
    'When the report content last changed; set by trigger pfmea_reports_touch_updated_at.';
