-- Baseline reproduction of A.1b.9 and A.1b.12 on the original schema.
begin;
insert into auth.users (id, email, raw_user_meta_data, aud, role)
values ('00000000-0000-0000-0000-00000000000b', 'low@atlas.test', '{}', 'authenticated', 'authenticated');
insert into public.documents (title, file_path, criticality) values ('Low doc','l.pdf','low'), ('High doc','h.pdf','high');
update public.llm_config set cloud_key = 'sk-canary-not-a-real-key' where id = 1;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
set local role authenticated;
select 'docs_visible_before' as check, count(*)::text as value from public.documents;
select 'llm_config_select_privilege' as check, has_table_privilege('authenticated','public.llm_config','SELECT')::text as value;
update public.accounts set role = 'admin', criticality_level = 'high' where id = auth.uid();
select 'docs_visible_after_self_update' as check, count(*)::text as value from public.documents;
rollback;