-- Quality records are retained records (IATF 16949 7.5.3.2.1): a signed-in
-- user could delete an 8D report, an audit programme, a PFMEA or an audit
-- checklist straight through the table, and no audit-trail entry recorded it.
-- No screen or route deletes them, so the direct path is closed: only the
-- service role (retention jobs, the demo seed) can delete one.
drop policy if exists eight_d_reports_delete on public.eight_d_reports;
drop policy if exists audit_programs_delete on public.audit_programs;
drop policy if exists pfmea_reports_delete on public.pfmea_reports;
drop policy if exists audit_checklists_delete on public.audit_checklists;
drop policy if exists audit_plans_delete on public.audit_plans;
revoke delete on table
    public.eight_d_reports,
    public.audit_programs,
    public.pfmea_reports,
    public.audit_checklists,
    public.audit_plans
from authenticated, anon;
