-- pgTAP: fixes from the second independent review (migration 20261221000300).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(11);

insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('00000000-0000-0000-0000-0000000000a2', 'admin2@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b2', 'user2@atlas.test', '{}', 'authenticated', 'authenticated');
update public.accounts set role = 'admin', criticality_level = 'high' where id = '00000000-0000-0000-0000-0000000000a2';

insert into public.documents (id, title, file_path, criticality, language)
values ('30000000-0000-0000-0000-000000000001', 'Doc', 'doc.pdf', 'low', 'en');
insert into public.document_chunks (document_id, content, chunk_index)
values ('30000000-0000-0000-0000-000000000001', 'original chunk', 0);

create or replace function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ------------------------------------------ admin edits another user's row
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000a2');
select lives_ok(
  $$ select public.admin_set_user_access('00000000-0000-0000-0000-0000000000b2', new_criticality => 'medium') $$,
  'an admin changes another user''s clearance without sending the role');
reset role;
select is(
  (select role::text || '/' || criticality_level::text from public.accounts where id = '00000000-0000-0000-0000-0000000000b2'),
  'user/medium', 'the omitted role is kept and the clearance is changed');
select is(
  (select count(*)::int from public.audit_trail where action = 'role_change' and query like '%criticality=medium%'),
  1, 'the change is audited with the resulting values');

select pg_temp.login('00000000-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.admin_set_user_access(auth.uid(), new_role => 'user') $$,
  '22023', null, 'self-demotion is still refused when only the role is sent');

-- --------------------------------------------- PFMEA reports: server only
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000b2');
select throws_ok(
  $$ insert into public.pfmea_reports (user_id, process, product, rows)
     values (auth.uid(), 'p', 'q', '[{"severity":10,"occurrence":10,"detection":10,"actionPriority":"L"}]') $$,
  '42501', null, 'a user cannot store a PFMEA report with a forged Action Priority');

-- ------------------------------------------- chunk replacement: worker only
select throws_ok(
  $$ select public.replace_document_chunks('30000000-0000-0000-0000-000000000001', 'ollama/nomic-embed-text', '[]') $$,
  '42501', null, 'users cannot call replace_document_chunks');

reset role;
select throws_ok(
  $$ select public.replace_document_chunks('30000000-0000-0000-0000-000000000001', 'ollama/nomic-embed-text',
       jsonb_build_array(jsonb_build_object('content', 'new', 'chunk_index', 0, 'embedding', '[1,2,3]'))) $$,
  '22000', null, 'a batch with a wrong-dimension vector is rejected');
select is(
  (select string_agg(content, ',') from public.document_chunks where document_id = '30000000-0000-0000-0000-000000000001'),
  'original chunk', 'a failed replacement keeps the previous chunks (atomic)');

select is(
  public.replace_document_chunks('30000000-0000-0000-0000-000000000001', 'ollama/nomic-embed-text',
    jsonb_build_array(
      jsonb_build_object('content', 'first', 'chunk_index', 0, 'metadata', jsonb_build_object('section', '4.2'),
                         'embedding', (select array_agg(0.01) from generate_series(1, 768))::extensions.vector::text),
      jsonb_build_object('content', 'second', 'chunk_index', 1,
                         'embedding', (select array_agg(0.02) from generate_series(1, 768))::extensions.vector::text))),
  2, 'a valid batch replaces the chunks');
select is(
  (select string_agg(content || ':' || embedding_model_id || ':' || coalesce(metadata->>'section', '-'), ',' order by chunk_index)
     from public.document_chunks where document_id = '30000000-0000-0000-0000-000000000001'),
  'first:ollama/nomic-embed-text:4.2,second:ollama/nomic-embed-text:-',
  'new chunks carry the model id and metadata');

select is((select local_model from public.llm_config where id = 1), 'qualitypilot/gemma4-e4b-text', 'the default local model matches .env.example');

select * from finish();
rollback;
