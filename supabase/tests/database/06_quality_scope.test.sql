-- pgTAP: migration 20261222001000. 8D reports are read under the clearance of
-- the documents they were drafted from; quality records outlive a deleted
-- user; the Action Priority of an action is read from the PFMEA row it cites;
-- only the server writes the audit trail; creators and admins can still delete.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(16);

insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('00000000-0000-0000-0000-0000000006a1', 'scope-admin@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000006b1', 'scope-high@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000006c1', 'scope-low@atlas.test', '{}', 'authenticated', 'authenticated');
update public.accounts set role = 'admin', criticality_level = 'low' where id = '00000000-0000-0000-0000-0000000006a1';
update public.accounts set role = 'user', criticality_level = 'high' where id = '00000000-0000-0000-0000-0000000006b1';
update public.accounts set role = 'user', criticality_level = 'low' where id = '00000000-0000-0000-0000-0000000006c1';

create or replace function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- Records written by the server (service role).
set local role service_role;
insert into public.eight_d_reports (id, reference, title, customer, part, received_on, criticality, created_by)
values
  ('60000000-0000-0000-0000-000000000001', '8D-SCOPE-001', 'Drafted from a High procedure', 'Test customer', 'HSG-100',
   '2026-12-01', 'high', '00000000-0000-0000-0000-0000000006b1'),
  ('60000000-0000-0000-0000-000000000002', '8D-SCOPE-002', 'Drafted from Low documents', 'Test customer', 'BR-100',
   '2026-12-02', 'low', '00000000-0000-0000-0000-0000000006b1');
insert into public.pfmea_reports (id, user_id, process, product, defects, rows)
values ('61000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000006b1', 'Scope line', 'Scope part', '[]',
        '[{"processStep": "OP 10", "actionPriority": "H"}, {"processStep": "OP 20", "actionPriority": "L"}]');
insert into public.quality_actions (id, title, process, source, source_ref, pfmea_report_id, pfmea_row, owner_name, due_date, created_by)
values
  ('62000000-0000-0000-0000-000000000001', 'Action on row 1', 'Scope line', 'pfmea', 'PFMEA SCOPE row 1',
   '61000000-0000-0000-0000-000000000001', 1, 'Someone', '2027-01-15', '00000000-0000-0000-0000-0000000006b1'),
  ('62000000-0000-0000-0000-000000000002', 'Audit finding', 'Receiving', 'audit', 'Audit 2026-11',
   null, null, 'Someone', '2027-01-20', '00000000-0000-0000-0000-0000000006b1');
insert into public.audit_programs (id, title, standard, request, program, created_by)
values ('63000000-0000-0000-0000-000000000001', 'Scope programme', 'ISO9001', '{"x": 1}', '{"audits": []}',
        '00000000-0000-0000-0000-0000000006b1');

-- ------------------------------------------------------------ 8D clearance
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select is((select count(*)::int from public.eight_d_reports where reference like '8D-SCOPE-%'), 1,
  'a low-clearance user sees only the Low 8D report');
select is((select count(*)::int from public.eight_d_reports where id = '60000000-0000-0000-0000-000000000001'), 0,
  'a low-clearance user cannot read an 8D report drafted from High documents');

reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006b1');
select is((select count(*)::int from public.eight_d_reports where reference like '8D-SCOPE-%'), 2,
  'a high-clearance user reads both reports');

reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006a1');
select is((select count(*)::int from public.eight_d_reports where reference like '8D-SCOPE-%'), 2,
  'an admin reads every report, whatever their own clearance');

reset role;
select ok(has_column_privilege('authenticated', 'public.eight_d_reports', 'criticality', 'UPDATE') = false,
  'users cannot lower the criticality of a report');

-- ------------------------------------------ Action Priority from the PFMEA row
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select is((select action_priority from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), 'H',
  'the action shows the AP of the row it cites, even to a user who cannot read that PFMEA');
select is((select action_priority from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000002'), null,
  'an action that cites no PFMEA row has no AP');
select is((select count(*)::int from public.pfmea_reports where id = '61000000-0000-0000-0000-000000000001'), 0,
  'the PFMEA itself stays private to its creator and admins');

reset role;
set local role service_role;
update public.pfmea_reports
   set rows = '[{"processStep": "OP 10", "actionPriority": "M"}, {"processStep": "OP 20", "actionPriority": "L"}]'
 where id = '61000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select is((select action_priority from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), 'M',
  'when the row is re-rated, the action follows: the AP cannot go stale');

reset role;
set local role anon;
select throws_ok($$ select * from public.open_quality_actions() $$, '42501', null,
  'anonymous users cannot list actions');

-- -------------------------------------------------- audit trail is server-only
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select throws_ok(
  $$ insert into public.audit_trail (user_id, action, query)
     values ('00000000-0000-0000-0000-0000000006c1', 'eight_d_edit', 'Saved 8D 8D-FORGED') $$,
  '42501', null, 'a user cannot forge an audit-trail entry');

-- -------------------------------------------- creators and admins can delete
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006b1');
delete from public.eight_d_reports where id = '60000000-0000-0000-0000-000000000002';
reset role;
select is((select count(*)::int from public.eight_d_reports where id = '60000000-0000-0000-0000-000000000002'), 0,
  'the creator can delete their 8D report');

select pg_temp.login('00000000-0000-0000-0000-0000000006a1');
delete from public.audit_programs where id = '63000000-0000-0000-0000-000000000001';
reset role;
select is((select count(*)::int from public.audit_programs where id = '63000000-0000-0000-0000-000000000001'), 0,
  'an admin can delete another user''s audit programme');

-- ---------------------------------------- records outlive a deleted user
insert into public.audit_trail (user_id, action, query)
values ('00000000-0000-0000-0000-0000000006b1', 'eight_d_edit', 'Saved 8D 8D-SCOPE-001');
delete from auth.users where id = '00000000-0000-0000-0000-0000000006b1';
select is((select created_by from public.eight_d_reports where id = '60000000-0000-0000-0000-000000000001'), null,
  'deleting a user keeps their 8D report and clears the creator');
select is((select count(*)::int from public.pfmea_reports where id = '61000000-0000-0000-0000-000000000001'), 1,
  'deleting a user keeps their PFMEA');
select is((select user_id from public.audit_trail where query = 'Saved 8D 8D-SCOPE-001'), null,
  'deleting a user keeps their audit-trail entries');

select * from finish();
rollback;
