-- pgTAP: BM25 lexical search (migration 20261221000400).
-- Expected scores are computed by hand from the formula in the migration
-- (k1 = 1.2, b = 0.75, Lucene idf), with the english configuration:
--   A 'gauge gauge calibration' -> gaug x2, calibr       (3 tokens)
--   B 'calibration interval'    -> calibr, interv        (2 tokens)
--   C 'torque wrench'           -> torqu, wrench         (2 tokens)
--   H 'gauge secret kestrel'    -> gaug, secret, kestrel (3 tokens, high criticality)
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(13);

-- BM25 scores depend on corpus-wide statistics (document count, average
-- length), so the expected values hold only for the four fixture chunks.
-- Start from an empty corpus: this file runs in one transaction that ends in
-- rollback, so rows already in the database (the demo) come back afterwards.
delete from public.document_chunks;
delete from public.documents;

insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('00000000-0000-0000-0000-0000000000c1', 'low-bm25@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000c2', 'high-bm25@atlas.test', '{}', 'authenticated', 'authenticated');
update public.accounts set role = 'user', criticality_level = 'low' where id = '00000000-0000-0000-0000-0000000000c1';
update public.accounts set role = 'user', criticality_level = 'high' where id = '00000000-0000-0000-0000-0000000000c2';

insert into public.documents (id, title, file_path, criticality, language)
values
  ('40000000-0000-0000-0000-000000000001', 'Low doc', 'low.pdf', 'low', 'en'),
  ('40000000-0000-0000-0000-000000000002', 'High doc', 'high.pdf', 'high', 'en');
insert into public.document_chunks (id, document_id, content, chunk_index)
values
  ('41000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000001', 'gauge gauge calibration', 0),
  ('41000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000001', 'calibration interval', 1),
  ('41000000-0000-0000-0000-00000000000c', '40000000-0000-0000-0000-000000000001', 'torque wrench', 2),
  ('41000000-0000-0000-0000-0000000000ff', '40000000-0000-0000-0000-000000000002', 'gauge secret kestrel', 0);

create or replace function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select is(
  (select token_count from public.document_chunks where id = '41000000-0000-0000-0000-00000000000a'),
  3, 'token_count counts repeated terms (BM25 document length)');

-- ------------------------------------------------------------ low clearance
select pg_temp.login('00000000-0000-0000-0000-0000000000c1');

select is(
  (select array_agg(chunk_id::text) from public.search_chunks_bm25('gauge', 10)),
  array['41000000-0000-0000-0000-00000000000a'], 'a low user finds only the readable chunk');

-- Visible corpus: N = 3, avgdl = 7/3, df(gaug) = 1.
select ok(
  abs((select score from public.search_chunks_bm25('gauge', 10))
      - ln(1 + (3 - 1 + 0.5) / (1 + 0.5)) * (2 * 2.2) / (2 + 1.2 * (0.25 + 0.75 * 3 / (7.0 / 3)))) < 1e-9,
  'the score matches the hand-computed BM25 value over the visible corpus');

select is(
  (select count(*)::int from public.search_chunks_bm25('kestrel', 10)),
  0, 'a high-criticality term returns nothing to a low user');

select is(
  (select array_agg(chunk_id::text order by chunk_id) from public.search_chunks_bm25('calibration torque', 10)),
  array['41000000-0000-0000-0000-00000000000a', '41000000-0000-0000-0000-00000000000b', '41000000-0000-0000-0000-00000000000c'],
  'query terms are combined with OR (a chunk needs only one term)');

select is(
  (select chunk_id::text from public.search_chunks_bm25('calibration interval', 10) limit 1),
  '41000000-0000-0000-0000-00000000000b', 'the chunk matching more query terms ranks first');

select is(
  (select count(*)::int from public.search_chunks_bm25('the and of', 10)),
  0, 'a stop-word-only query returns nothing instead of failing');

select is(
  (select count(*)::int from public.search_chunks_bm25(null, 10)),
  0, 'a null query returns nothing');

select is(
  (select array_agg(chunk_id::text) from public.search_chunks_hybrid(
      (select array_agg(0.01) from generate_series(1, 768))::extensions.vector,
      'ollama/nomic-embed-text', 'torque wrench', 5)),
  array['41000000-0000-0000-0000-00000000000c'],
  'hybrid search uses the BM25 branch (chunks without vectors are still found lexically)');

-- ----------------------------------------------------------- high clearance
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000c2');

select is(
  (select array_agg(chunk_id::text) from public.search_chunks_bm25('kestrel', 10)),
  array['41000000-0000-0000-0000-0000000000ff'], 'a high user finds the high-criticality chunk');

-- Visible corpus: N = 4, avgdl = 10/4, df(gaug) = 2: statistics follow the caller's clearance.
select ok(
  abs((select score from public.search_chunks_bm25('gauge', 10) where chunk_id = '41000000-0000-0000-0000-00000000000a')
      - ln(1 + (4 - 2 + 0.5) / (2 + 0.5)) * (2 * 2.2) / (2 + 1.2 * (0.25 + 0.75 * 3 / 2.5))) < 1e-9,
  'statistics are computed over the caller''s visible chunks only');

-- ------------------------------------------- ingestion writes as service_role
reset role;
set local role service_role;
select lives_ok(
  $$ insert into public.document_chunks (document_id, content, chunk_index)
     values ('40000000-0000-0000-0000-000000000001', 'service role chunk', 9) $$,
  'the ingestion role can write chunks (the generated token_count column is executable)');

-- ---------------------------------------------------------------- anonymous
reset role;
select ok(
  not has_function_privilege('anon', 'public.search_chunks_bm25(text, integer, double precision, double precision)', 'execute'),
  'anonymous users cannot call search_chunks_bm25');

select * from finish();
rollback;
