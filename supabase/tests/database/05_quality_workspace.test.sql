-- pgTAP: Quality workspace tables (migration 20261222000400): read access for
-- signed-in users only, writes limited to the creator or an admin, creator
-- immutable, Action Priority only on PFMEA actions.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(21);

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

-- ------------------------------------------------------------- author writes
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');

select lives_ok(
  $$ insert into public.quality_actions (id, title, process, source, action_priority, owner_name, due_date)
     values ('30000000-0000-0000-0000-000000000001', 'Add torque audit at station 30', 'Final assembly', 'pfmea', 'H', 'Tomas Reyes', '2027-01-15') $$,
  'a user can record an action');

select is(
  (select created_by from public.quality_actions where id = '30000000-0000-0000-0000-000000000001'),
  '00000000-0000-0000-0000-0000000000b1'::uuid,
  'created_by defaults to the signed-in user');

select throws_ok(
  $$ insert into public.quality_actions (title, process, source, owner_name, due_date, created_by)
     values ('Forged author', 'Final assembly', 'audit', 'Someone', '2027-01-15', '00000000-0000-0000-0000-0000000000c1') $$,
  '42501', null, 'a user cannot record an action in another user''s name');

select throws_ok(
  $$ insert into public.quality_actions (title, process, source, action_priority, owner_name, due_date)
     values ('AP on an audit action', 'Receiving', 'audit', 'H', 'Someone', '2027-01-15') $$,
  '23514', null, 'Action Priority is accepted only on PFMEA actions');

select throws_ok(
  $$ update public.quality_actions set status = 'done' where id = '30000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'a done action needs a completion date');

select lives_ok(
  $$ update public.quality_actions set status = 'done', completed_on = '2027-01-10', created_by = '00000000-0000-0000-0000-0000000000c1'
     where id = '30000000-0000-0000-0000-000000000001' $$,
  'the author can close their action');

reset role;
select is(
  (select created_by from public.quality_actions where id = '30000000-0000-0000-0000-000000000001'),
  '00000000-0000-0000-0000-0000000000b1'::uuid,
  'created_by cannot be changed by an update');

select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
select lives_ok(
  $$ insert into public.eight_d_reports (id, reference, title, customer, part, received_on)
     values ('40000000-0000-0000-0000-000000000001', '8D-TEST-001', 'Burr on bracket edge', 'Test customer', 'BR-100', '2026-12-01') $$,
  'a user can open an 8D report');

select throws_ok(
  $$ insert into public.eight_d_reports (reference, title, customer, part, received_on, report)
     values ('8D-TEST-002', 'Array body', 'Test customer', 'BR-100', '2026-12-01', '[]') $$,
  '23514', null, 'the 8D report body must be a JSON object');

-- --------------------------------------------------------- other user
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000c1');

select is((select count(*)::int from public.quality_actions where id = '30000000-0000-0000-0000-000000000001'), 1,
  'any signed-in user can read actions');

update public.quality_actions set title = 'Changed by another user' where id = '30000000-0000-0000-0000-000000000001';
update public.eight_d_reports set title = 'Changed by another user' where id = '40000000-0000-0000-0000-000000000001';
delete from public.eight_d_reports where id = '40000000-0000-0000-0000-000000000001';

reset role;
select is((select title from public.quality_actions where id = '30000000-0000-0000-0000-000000000001'),
  'Add torque audit at station 30', 'another user cannot change an action');
select is((select title from public.eight_d_reports where id = '40000000-0000-0000-0000-000000000001'),
  'Burr on bracket edge', 'another user cannot change or delete an 8D report');

-- ---------------------------------------------------------------- admin
select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
update public.eight_d_reports set closed_on = '2026-12-20' where id = '40000000-0000-0000-0000-000000000001';
reset role;
select is((select closed_on from public.eight_d_reports where id = '40000000-0000-0000-0000-000000000001'),
  '2026-12-20'::date, 'an admin can update any 8D report');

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
