-- pgTAP: migrations 20261223000100 and 20261223000200. A PFMEA's updated_at
-- moves when its content or AP table changes, stays when neither does, and
-- cannot be written directly.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(6);

insert into auth.users (id, email, raw_user_meta_data, aud, role)
values ('00000000-0000-0000-0000-0000000007a1', 'revised-owner@atlas.test', '{}', 'authenticated', 'authenticated');

set local role service_role;
insert into public.pfmea_reports (id, user_id, process, product, defects, rows, created_at, updated_at)
values ('71000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000007a1', 'Revised line',
        'Revised part', '[]', '[{"id": "row-a", "processStep": "OP 10"}]',
        '2026-01-05 08:00+00', '2026-02-10 09:00+00');
reset role;

select is((select updated_at from public.pfmea_reports where id = '71000000-0000-0000-0000-000000000001'),
  '2026-02-10 09:00+00'::timestamptz, 'an insert keeps the revision time it is given');

update public.pfmea_reports set generated_content = 'free-form text'
where id = '71000000-0000-0000-0000-000000000001';
select is((select updated_at from public.pfmea_reports where id = '71000000-0000-0000-0000-000000000001'),
  '2026-02-10 09:00+00'::timestamptz, 'a change outside the content leaves the revision time');

update public.pfmea_reports set updated_at = '2000-01-01 00:00+00'
where id = '71000000-0000-0000-0000-000000000001';
select is((select updated_at from public.pfmea_reports where id = '71000000-0000-0000-0000-000000000001'),
  '2026-02-10 09:00+00'::timestamptz, 'a direct write to updated_at is discarded');

update public.pfmea_reports set rows = '[{"id": "row-a", "processStep": "OP 10 Turning"}]'
where id = '71000000-0000-0000-0000-000000000001';
select is((select updated_at from public.pfmea_reports where id = '71000000-0000-0000-0000-000000000001'),
  now(), 'editing the rows sets the revision time to now');

-- Back to an old revision time with triggers off, so the next change shows.
set local session_replication_role = replica;
update public.pfmea_reports set updated_at = '2026-02-10 09:00+00'
where id = '71000000-0000-0000-0000-000000000001';
set local session_replication_role = origin;
update public.pfmea_reports set ap_table_id = 'aiag-vda-2019'
where id = '71000000-0000-0000-0000-000000000001';
select is((select updated_at from public.pfmea_reports where id = '71000000-0000-0000-0000-000000000001'),
  now(), 'changing the AP table, which recomputes every AP, is a revision');

select is((select created_at from public.pfmea_reports where id = '71000000-0000-0000-0000-000000000001'),
  '2026-01-05 08:00+00'::timestamptz, 'the creation time never moves');

select * from finish();
rollback;
