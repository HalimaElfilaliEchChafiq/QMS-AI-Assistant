-- An action raised by an 8D is read under that report's clearance
-- (migration 20261222001100). An 8D action that named no report would be
-- readable by everyone, so the link is now required: the rule fails closed.
-- The 8D reports themselves cannot be deleted by users (migration
-- 20261222001200); the service role deletes an 8D's actions before the report.
do $$
declare
    unlinked integer;
begin
    select count(*) into unlinked
    from public.quality_actions
    where source = '8d' and eight_d_report_id is null;
    if unlinked > 0 then
        raise exception
            '% 8D action(s) name no 8D report; set quality_actions.eight_d_report_id before applying this migration',
            unlinked;
    end if;
end $$;

alter table public.quality_actions add constraint quality_actions_eight_d_link
    check (source <> '8d' or eight_d_report_id is not null);
