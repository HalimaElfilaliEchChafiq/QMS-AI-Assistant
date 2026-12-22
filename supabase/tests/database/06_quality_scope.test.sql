-- pgTAP: migrations 20261222001000 and 20261222001100. 8D reports, and the
-- actions they raised, are read under the clearance of the documents the
-- report was drafted from; quality records outlive a deleted user; the Action
-- Priority of an action is read from the PFMEA row it cites by id, wherever
-- that row moves; only the server writes the audit trail; quality records
-- cannot be deleted through the table (migration 20261222001200).
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(29);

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
        '[{"id": "row-a", "processStep": "OP 10", "actionPriority": "H"}, {"id": "row-b", "processStep": "OP 20", "actionPriority": "L"}]');
insert into public.quality_actions (id, title, process, source, source_ref, pfmea_report_id, pfmea_row_id, eight_d_report_id, owner_name, due_date, created_by)
values
  ('62000000-0000-0000-0000-000000000001', 'Action on row 1', 'Scope line', 'pfmea', 'PFMEA SCOPE row 1',
   '61000000-0000-0000-0000-000000000001', 'row-a', null, 'Someone', '2027-01-15', '00000000-0000-0000-0000-0000000006b1'),
  ('62000000-0000-0000-0000-000000000002', 'Audit finding', 'Receiving', 'audit', 'Audit 2026-11',
   null, null, null, 'Someone', '2027-01-20', '00000000-0000-0000-0000-0000000006b1'),
  ('62000000-0000-0000-0000-000000000003', 'Containment from the High 8D', 'Scope line', '8d', '8D-SCOPE-001 D3',
   null, null, '60000000-0000-0000-0000-000000000001', 'Someone', '2027-01-25', '00000000-0000-0000-0000-0000000006b1'),
  ('62000000-0000-0000-0000-000000000004', 'Containment from the Low 8D', 'Scope line', '8d', '8D-SCOPE-002 D3',
   null, null, '60000000-0000-0000-0000-000000000002', 'Someone', '2027-01-26', '00000000-0000-0000-0000-0000000006b1');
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
   set rows = '[{"id": "row-a", "processStep": "OP 10", "actionPriority": "M"}, {"id": "row-b", "processStep": "OP 20", "actionPriority": "L"}]'
 where id = '61000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select is((select action_priority from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), 'M',
  'when the row is re-rated, the action follows: the AP cannot go stale');

-- A row is inserted above the cited one: the action still cites the same row.
reset role;
set local role service_role;
update public.pfmea_reports
   set rows = '[{"id": "row-new", "processStep": "OP 5", "actionPriority": "L"}, {"id": "row-b", "processStep": "OP 20", "actionPriority": "L"}, {"id": "row-a", "processStep": "OP 10", "actionPriority": "H"}]'
 where id = '61000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select is((select action_priority from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), 'H',
  'after rows are added and reordered, the action reads the AP of the row it cited, not of the row now at its old position');
select is((select source_ref from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), 'PFMEA SCOPE row 3',
  'the reference names the cited row''s current position');

reset role;
set local role service_role;
update public.pfmea_reports
   set rows = '[{"id": "row-b", "processStep": "OP 20", "actionPriority": "L"}]'
 where id = '61000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006c1');
select is((select action_priority from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), null,
  'when the cited row is deleted, the action shows no AP instead of another row''s');
select is((select source_ref from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000001'), 'PFMEA SCOPE row removed',
  'and its reference says the row was removed');

-- ------------------------------------------- 8D actions follow the clearance
select is((select count(*)::int from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000003'), 0,
  'a low-clearance user does not see an action raised by an 8D drafted from High documents');
select is((select count(*)::int from public.quality_actions where id = '62000000-0000-0000-0000-000000000003'), 0,
  'nor can they read it from the table');
select is((select count(*)::int from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000004'), 1,
  'they do see the action of an 8D they can read');

reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006b1');
select is((select count(*)::int from public.open_quality_actions() where id in ('62000000-0000-0000-0000-000000000003', '62000000-0000-0000-0000-000000000004')), 2,
  'a high-clearance user sees the actions of both reports');

reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006a1');
select is((select count(*)::int from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000003'), 1,
  'an admin sees every action');

-- The service role has no user and no clearance: it gets no 8D action, so
-- server code calls the function in the user's own session.
reset role;
select set_config('request.jwt.claims', '', true);
set local role service_role;
select is((select count(*)::int from public.open_quality_actions() where id = '62000000-0000-0000-0000-000000000003'), 0,
  'the service role, which has no clearance, gets no action raised by an 8D');
select throws_ok(
  $$ insert into public.quality_actions (title, process, source, source_ref, owner_name, due_date)
     values ('8D action without its report', 'Scope line', '8d', '8D-SCOPE-001 D5', 'Someone', '2027-02-01') $$,
  '23514', null, 'an 8D action must name its report, so it can never be readable by everyone');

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

-- --------------------------------- quality records cannot be deleted directly
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006b1');
select throws_ok($$ delete from public.eight_d_reports where id = '60000000-0000-0000-0000-000000000002' $$,
  '42501', null, 'the creator cannot delete their 8D report through the table');
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000006a1');
select throws_ok($$ delete from public.audit_programs where id = '63000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'nor can an admin delete an audit programme');
select throws_ok($$ delete from public.pfmea_reports where id = '61000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'nor a PFMEA');
reset role;
select ok(not has_table_privilege('authenticated', 'public.audit_checklists', 'DELETE')
          and not has_table_privilege('authenticated', 'public.audit_plans', 'DELETE'),
  'audit checklists and plans cannot be deleted by users either');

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
