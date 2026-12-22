-- Quality workspace: signed-in users read under RLS; every write goes through a
-- server route that authenticates, validates with the application schema and
-- then writes with the service role (as pfmea_reports already does).
--
-- Why: with direct INSERT/UPDATE grants a user could call PostgREST and
--   * store an audit programme the planner never produced (an empty JSON object
--     broke the cockpit for every user),
--   * write any Action Priority into quality_actions, although AP must come from
--     @kit/quality and never from a person or the model,
--   * store an 8D report body that skips the application schema.
-- Independent review of phase 6, findings 2, 3 and 10 (docs/AUDIT.md).

drop policy if exists quality_actions_insert on public.quality_actions;
drop policy if exists quality_actions_update on public.quality_actions;
drop policy if exists quality_actions_delete on public.quality_actions;
revoke insert, update, delete on table public.quality_actions from authenticated;

drop policy if exists eight_d_reports_insert on public.eight_d_reports;
drop policy if exists eight_d_reports_update on public.eight_d_reports;
revoke insert, update on table public.eight_d_reports from authenticated;

drop policy if exists audit_programs_insert on public.audit_programs;
revoke insert on table public.audit_programs from authenticated;

-- Deleting stays a direct, RLS-checked operation (creator or admin) for 8D
-- reports and audit programmes; deleting cannot store invalid content.
