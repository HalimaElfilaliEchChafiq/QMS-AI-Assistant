-- pgTAP: access-control regression tests for findings A.1b.9, A.1b.10, A.1b.12, A.1b.13
-- and the independent review (trigger, accounts grants, port rule).
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(29);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('00000000-0000-0000-0000-00000000000a', 'admin@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000000b', 'low@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000000c', 'medium@atlas.test', '{}', 'authenticated', 'authenticated');

update public.accounts set role = 'admin', criticality_level = 'high' where id = '00000000-0000-0000-0000-00000000000a';
update public.accounts set criticality_level = 'medium' where id = '00000000-0000-0000-0000-00000000000c';

insert into public.documents (id, title, file_path, criticality, language)
values
  ('10000000-0000-0000-0000-000000000001', 'Low doc', 'low.pdf', 'low', 'en'),
  ('10000000-0000-0000-0000-000000000002', 'Medium doc', 'med.pdf', 'medium', 'en'),
  ('10000000-0000-0000-0000-000000000003', 'High doc', 'high.pdf', 'high', 'en');

insert into public.document_chunks (document_id, content, chunk_index)
values
  ('10000000-0000-0000-0000-000000000001', 'calibration interval public canary', 0),
  ('10000000-0000-0000-0000-000000000002', 'calibration interval medium canary', 0),
  ('10000000-0000-0000-0000-000000000003', 'calibration interval secret canary', 0);

create or replace function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------- A.1b.9 escalation
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');

select is((select count(*)::int from public.documents where id::text like '10000000-%'), 1, 'low user sees only the low document');

select throws_ok(
  $$ update public.accounts set role = 'admin' where id = auth.uid() $$,
  '42501', null, 'user cannot grant themselves admin');

select throws_ok(
  $$ update public.accounts set criticality_level = 'high' where id = auth.uid() $$,
  '42501', null, 'user cannot raise their own clearance');

select lives_ok(
  $$ update public.accounts set name = 'Low User' where id = auth.uid() $$,
  'user can still update their display name');

select throws_ok(
  $$ select public.admin_set_user_access(auth.uid(), 'admin', 'high') $$,
  '42501', null, 'admin_set_user_access refuses non-admin callers');

select throws_ok(
  $$ insert into public.accounts (id, name, email) values (gen_random_uuid(), 'x', 'x@atlas.test') $$,
  '42501', null, 'user cannot insert account rows');
select throws_ok(
  $$ delete from public.accounts where id = auth.uid() $$,
  '42501', null, 'user cannot delete account rows');

-- The column grants above stop the escalation first. Grant the columns
-- temporarily to prove the trigger is a second, independent barrier.
reset role;
grant update (role, criticality_level) on public.accounts to authenticated;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select throws_ok(
  $$ update public.accounts set role = 'admin' where id = auth.uid() $$,
  '42501', 'role and criticality_level can only be changed by an administrator',
  'the trigger blocks a role change even when the column is granted');
select throws_ok(
  $$ update public.accounts set criticality_level = 'high' where id = auth.uid() $$,
  '42501', 'role and criticality_level can only be changed by an administrator',
  'the trigger blocks a clearance change even when the column is granted');
reset role;
revoke update (role, criticality_level) on public.accounts from authenticated;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');

select is((select count(*)::int from public.documents where id::text like '10000000-%'), 1, 'after the attempts the low user still sees one document');
select is(
  (select count(*)::int from public.search_chunks_fulltext('calibration interval', 50) where document_id::text like '10000000-%'),
  1, 'fulltext search returns only the low chunk');
select is(
  (select count(*)::int from public.search_chunks_fulltext('secret canary', 50)),
  0, 'fulltext search never returns the high canary');
select is(
  (select count(*)::int from public.document_chunks where content like '%secret%'),
  0, 'direct select cannot read the high chunk');

-- ------------------------------------------------------ medium clearance
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000c');
select is((select count(*)::int from public.documents where id::text like '10000000-%'), 2, 'medium user sees low and medium documents');
select is(
  (select count(*)::int from public.search_chunks_fulltext('canary', 50)),
  2, 'medium user search excludes the high chunk');

-- ------------------------------------------------- A.1b.12 secret exposure
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from public.llm_config), 0, 'non-admin cannot read llm_config');
reset role;
select hasnt_column('public', 'llm_config', 'cloud_key', 'no API key column exists');

-- ---------------------------------------------------------------- admin
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select is((select count(*)::int from public.documents where id::text like '10000000-%'), 3, 'admin sees every document');
select is((select count(*)::int from public.llm_config), 1, 'admin reads llm_config');

select lives_ok(
  $$ select public.admin_set_user_access('00000000-0000-0000-0000-00000000000b', 'user', 'medium') $$,
  'admin can change a user clearance through the audited function');
select is(
  (select count(*)::int from public.audit_trail where action = 'role_change'),
  1, 'the access change is written to the audit trail');
select throws_ok(
  $$ select public.admin_set_user_access(auth.uid(), 'user', 'low') $$,
  '22023', null, 'admin cannot demote themselves');
select throws_ok(
  $$ select public.admin_set_user_access('00000000-0000-0000-0000-0000000000ff', 'user', 'low') $$,
  'P0002', null, 'unknown user is reported');

-- ------------------------------------------------------- A.1b.13 SSRF
select throws_ok(
  $$ update public.llm_config set local_url = 'http://169.254.169.254' where id = 1 $$,
  '23514', null, 'metadata-service URL is rejected by the check constraint');
select lives_ok(
  $$ update public.llm_config set local_url = 'http://ollama:11434' where id = 1 $$,
  'the docker service name is accepted');
select throws_ok(
  $$ update public.llm_config set local_url = 'http://localhost:5432' where id = 1 $$,
  '23514', null, 'another port on an allowed host is rejected');
select throws_ok(
  $$ update public.llm_config set local_url = 'http://localhost' where id = 1 $$,
  '23514', null, 'a URL without the Ollama port is rejected');
select hasnt_column('public', 'llm_config', 'cloud_base_url', 'no stored endpoint can redirect the server key');

reset role;
select is(
  (select criticality_level::text from public.accounts where id = '00000000-0000-0000-0000-00000000000b'),
  'medium', 'the clearance change made by the admin persisted');

select * from finish();
rollback;
