/*
 * Security hardening (docs/AUDIT.md findings A.1b.9, A.1b.12, A.1b.13).
 *
 * 1. Privilege escalation: a signed-in user could run
 *    UPDATE public.accounts SET role = 'admin', criticality_level = 'high'
 *    on their own row. Fixed with
 *      - column-level UPDATE grants (only display fields),
 *      - a BEFORE UPDATE guard trigger on role / criticality_level,
 *      - an audited, admin-only SECURITY DEFINER function to change access.
 * 2. Cloud API key readable by every user: the key column is dropped. Provider
 *    keys live only in server-side environment variables. The config table is
 *    restricted to admins and exposes has_cloud_key as a derived boolean.
 * 3. SSRF via local_url: constrained to an allow-list of hosts.
 */

-- ---------------------------------------------------------------------------
-- 1a. Column-level grants on accounts
-- ---------------------------------------------------------------------------
revoke update on table public.accounts from authenticated;
grant update (name, picture_url, public_data) on table public.accounts to authenticated;

-- ---------------------------------------------------------------------------
-- 1b. Guard trigger: role and clearance can only change through
--     public.admin_set_user_access (which runs as the table owner).
-- ---------------------------------------------------------------------------
create or replace function kit.protect_access_fields() returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if current_user in ('authenticated', 'anon')
       and (new.role is distinct from old.role
            or new.criticality_level is distinct from old.criticality_level) then
        raise exception 'role and criticality_level can only be changed by an administrator'
            using errcode = '42501';
    end if;
    return new;
end;
$$;

drop trigger if exists protect_access_fields on public.accounts;
create trigger protect_access_fields
    before update on public.accounts
    for each row execute function kit.protect_access_fields();

-- ---------------------------------------------------------------------------
-- 1c. Audited admin-only function
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_user_access(
    target_user_id uuid,
    new_role public.app_role,
    new_criticality public.criticality_level
) returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    caller uuid := auth.uid();
begin
    if caller is null or (select a.role from public.accounts a where a.id = caller) is distinct from 'admin' then
        raise exception 'only administrators can change user access' using errcode = '42501';
    end if;

    if target_user_id = caller and new_role <> 'admin' then
        raise exception 'administrators cannot remove their own admin role' using errcode = '22023';
    end if;

    update public.accounts
       set role = new_role,
           criticality_level = new_criticality
     where id = target_user_id;

    if not found then
        raise exception 'user % not found', target_user_id using errcode = 'P0002';
    end if;

    insert into public.audit_trail (user_id, action, query)
    values (caller, 'role_change',
            format('target=%s role=%s criticality=%s', target_user_id, new_role, new_criticality));
end;
$$;

revoke all on function public.admin_set_user_access(uuid, public.app_role, public.criticality_level) from public, anon;
grant execute on function public.admin_set_user_access(uuid, public.app_role, public.criticality_level)
    to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. llm_config: no secrets in the database, admins only
-- ---------------------------------------------------------------------------
alter table public.llm_config drop column if exists cloud_key;
alter table public.llm_config
    add column if not exists cloud_provider text not null default 'openai'
        check (cloud_provider in ('openai', 'openai_compatible', 'anthropic')),
    add column if not exists cloud_base_url text;

drop policy if exists "Allow read access for authenticated users" on public.llm_config;
drop policy if exists "Allow update for admins only" on public.llm_config;

revoke all on table public.llm_config from anon, authenticated;
grant select, update on table public.llm_config to authenticated;

create policy llm_config_admin_select on public.llm_config
    for select to authenticated
    using (public.current_user_role() = 'admin');

create policy llm_config_admin_update on public.llm_config
    for update to authenticated
    using (public.current_user_role() = 'admin')
    with check (public.current_user_role() = 'admin');

-- ---------------------------------------------------------------------------
-- 3. SSRF: local_url must point at an allow-listed Ollama host.
--    The application enforces the same list (packages/llm/src/url-allowlist.ts).
-- ---------------------------------------------------------------------------
alter table public.llm_config drop constraint if exists llm_config_local_url_allowed;
alter table public.llm_config
    add constraint llm_config_local_url_allowed check (
        local_url ~ '^https?://(localhost|127\.0\.0\.1|ollama|host\.docker\.internal)(:[0-9]{1,5})?/?$'
    );
