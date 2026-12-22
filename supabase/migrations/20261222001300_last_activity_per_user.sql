-- The admin users list showed each account's latest audited action with one
-- query per account. This returns them all in one indexed pass. Only the
-- service role (the admin users route) may call it.
create or replace function public.last_audit_activity()
returns table (user_id uuid, last_at timestamptz)
language sql
stable
set search_path = ''
as $$
    select t.user_id, max(t.created_at)
    from public.audit_trail t
    where t.user_id is not null
    group by t.user_id;
$$;
revoke all on function public.last_audit_activity() from public, anon, authenticated;
grant execute on function public.last_audit_activity() to service_role;
