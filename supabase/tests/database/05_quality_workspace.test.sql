-- pgTAP: Quality workspace tables (migrations 20261222000400 and 0800): read
-- access for signed-in users only, writes only through the server routes
-- (service role), creator immutable, a PFMEA link only on PFMEA actions.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(23);

insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('00000000-0000-0000-0000-0000000000a1', 'qa-admin@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b1', 'qa-author@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000c1', 'qa-other@atlas.test', '{}', 'authenticated', 'authenticated');
update public.accounts set role = 'admin' where id = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ------------------------------------------- direct writes are refused
-- Signed-in users read; the server routes write with the service role after
-- validation (migration 20261222000800).
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');

select throws_ok(
  $$ insert into public.quality_actions (title, process, source, owner_name, due_date)
     values ('Forged action', 'Final assembly', 'pfmea', 'Tomas Reyes', '2027-01-15') $$,
  '42501', null, 'a user cannot write an action');

select throws_ok(
  $$ insert into public.eight_d_reports (reference, title, customer, part, received_on)
     values ('8D-TEST-009', 'Direct insert', 'Test customer', 'BR-100', '2026-12-01') $$,
  '42501', null, 'a user cannot insert an 8D report directly');

select throws_ok(
  $$ insert into public.audit_programs (title, standard, request, program)
     values ('Empty programme', 'ISO9001', '{}', '{}') $$,
  '42501', null, 'a user cannot insert an audit programme directly');

-- ------------------------------------------------ server-side writes
reset role;
set local role service_role;

select lives_ok(
  $$ insert into public.quality_actions (id, title, process, source, owner_name, due_date, created_by)
     values ('30000000-0000-0000-0000-000000000001', 'Add torque audit at station 30', 'Final assembly', 'pfmea',
             'Tomas Reyes', '2027-01-15', '00000000-0000-0000-0000-0000000000b1') $$,
  'the server can record an action');

select throws_ok(
  $$ insert into public.quality_actions (title, process, source, pfmea_row_id, owner_name, due_date, created_by)
     values ('PFMEA row on an audit action', 'Receiving', 'audit', 'row-3', 'Someone', '2027-01-15', '00000000-0000-0000-0000-0000000000b1') $$,
  '23514', null, 'only PFMEA actions can point at a PFMEA row');

select throws_ok(
  $$ update public.quality_actions set status = 'done' where id = '30000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'a done action needs a completion date');

select lives_ok(
  $$ update public.quality_actions set status = 'done', completed_on = '2027-01-10', created_by = '00000000-0000-0000-0000-0000000000c1'
     where id = '30000000-0000-0000-0000-000000000001' $$,
  'an action can be closed with a completion date');

reset role;
select is(
  (select created_by from public.quality_actions where id = '30000000-0000-0000-0000-000000000001'),
  '00000000-0000-0000-0000-0000000000b1'::uuid,
  'created_by cannot be changed by an update');

set local role service_role;
select lives_ok(
  $$ insert into public.eight_d_reports (id, reference, title, customer, part, received_on, created_by)
     values ('40000000-0000-0000-0000-000000000001', '8D-TEST-001', 'Burr on bracket edge', 'Test customer', 'BR-100',
             '2026-12-01', '00000000-0000-0000-0000-0000000000b1') $$,
  'the server can open an 8D report for a user');

select throws_ok(
  $$ insert into public.eight_d_reports (reference, title, customer, part, received_on, report, created_by)
     values ('8D-TEST-002', 'Array body', 'Test customer', 'BR-100', '2026-12-01', '[]', '00000000-0000-0000-0000-0000000000b1') $$,
  '23514', null, 'the 8D report body must be a JSON object');

-- ------------------------------------------------- other users and admins
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000c1');

select is((select count(*)::int from public.quality_actions where id = '30000000-0000-0000-0000-000000000001'), 1,
  'any signed-in user can read actions');

select throws_ok(
  $$ update public.eight_d_reports set title = 'Changed by another user' where id = '40000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'a user cannot update an 8D report directly');

select throws_ok($$ delete from public.eight_d_reports where id = '40000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'a user cannot delete an 8D report through the table');
reset role;
select is((select title from public.eight_d_reports where id = '40000000-0000-0000-0000-000000000001'),
  'Burr on bracket edge', 'the 8D report is still there');

select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ update public.eight_d_reports set closed_on = '2026-12-20' where id = '40000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'admins also save 8D reports through the server route');
reset role;

-- ---------------------------------------------------------------- anonymous
set local role anon;
select throws_ok($$ select count(*) from public.quality_actions $$, '42501', null, 'anonymous users cannot read actions');
select throws_ok($$ select count(*) from public.eight_d_reports $$, '42501', null, 'anonymous users cannot read 8D reports');
select throws_ok($$ select count(*) from public.audit_programs $$, '42501', null, 'anonymous users cannot read audit programmes');

reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000c1');
select throws_ok(
  $$ update public.audit_programs set title = 'x' $$,
  '42501', null, 'audit programmes are immutable once saved');

-- ------------------------------------- PFMEA rows: saved by the server only
reset role;
select ok(has_column_privilege('authenticated', 'public.pfmea_reports', 'rows', 'UPDATE') = false,
  'users cannot update stored PFMEA rows (Action Priority stays server-computed)');
select ok(has_column_privilege('service_role', 'public.pfmea_reports', 'rows', 'UPDATE'),
  'the server can save edited PFMEA rows');
select ok(has_column_privilege('service_role', 'public.pfmea_reports', 'user_id', 'UPDATE') = false,
  'the save route cannot reassign a PFMEA to another owner');

-- ------------------------------------------- user deletion removes the profile
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-0000000000c1';
select is((select count(*)::int from public.accounts where id = '00000000-0000-0000-0000-0000000000c1'), 0,
  'deleting a user deletes their account profile');

select * from finish();
rollback;
