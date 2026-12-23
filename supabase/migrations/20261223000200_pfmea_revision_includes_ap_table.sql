-- Migration 20261223000100 moved updated_at on changes to the rows, but not
-- on a change of the AP table: that recomputes the Action Priority of every
-- row, so it is a revision too. The trigger runs on every UPDATE; INSERT is
-- revoked from users, and the server sets updated_at on insert.
create or replace function public.pfmea_reports_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    -- A write to updated_at alone is discarded.
    if old.process is distinct from new.process
        or old.product is distinct from new.product
        or old.rows is distinct from new.rows
        or old.invalid_rows is distinct from new.invalid_rows
        or old.defects is distinct from new.defects
        or old.ap_table_id is distinct from new.ap_table_id then
        new.updated_at := now();
    else
        new.updated_at := old.updated_at;
    end if;
    return new;
end;
$$;
