-- pgTAP: embedding model registry (finding A.1.3) and re-index queue.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(28);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@atlas.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b1', 'low@atlas.test', '{}', 'authenticated', 'authenticated');
update public.accounts set role = 'admin', criticality_level = 'high' where id = '00000000-0000-0000-0000-0000000000a1';

insert into public.embedding_models (id, provider, model, dimension, is_active)
values ('test/other-1024', 'test', 'other', 1024, false);

insert into public.documents (id, title, file_path, criticality, language)
values
  ('20000000-0000-0000-0000-000000000001', 'Low doc', 'low.pdf', 'low', 'en'),
  ('20000000-0000-0000-0000-000000000002', 'High doc', 'high.pdf', 'high', 'en');

-- One-hot 768-d vectors: the query below is identical to the first one.
create or replace function pg_temp.onehot(i int) returns extensions.vector language sql as $$
  select (select array_agg(case when g = i then 1.0 else 0.0 end order by g) from generate_series(1, 768) g)::extensions.vector
$$;

insert into public.document_chunks (document_id, content, chunk_index, embedding, embedding_model_id)
values
  ('20000000-0000-0000-0000-000000000001', 'torque wrench calibration', 0, pg_temp.onehot(1), 'ollama/nomic-embed-text-v1.5-prefixed'),
  ('20000000-0000-0000-0000-000000000002', 'torque wrench secret canary', 0, pg_temp.onehot(1), 'ollama/nomic-embed-text-v1.5-prefixed');

-- 1,024-d vectors for BGE-M3 (migration 20261222000100): same layout.
create or replace function pg_temp.onehot1024(i int) returns extensions.vector language sql as $$
  select (select array_agg(case when g = i then 1.0 else 0.0 end order by g) from generate_series(1, 1024) g)::extensions.vector
$$;
insert into public.document_chunks (document_id, content, chunk_index, embedding, embedding_model_id)
values
  ('20000000-0000-0000-0000-000000000001', 'gauge repeatability study', 1, pg_temp.onehot1024(1), 'ollama/bge-m3'),
  ('20000000-0000-0000-0000-000000000002', 'gauge study secret canary', 1, pg_temp.onehot1024(1), 'ollama/bge-m3'),
  -- Same dimension and the same vector, but another model: must never be mixed in.
  ('20000000-0000-0000-0000-000000000001', 'fixture of another model', 2, pg_temp.onehot1024(1), 'test/other-1024');
select set_config('test.q1024', pg_temp.onehot1024(1)::text, true);

-- The query vector is kept in a transaction-local setting so the
-- authenticated role can use it without access to the temporary function.
select set_config('test.q', pg_temp.onehot(1)::text, true);

create or replace function pg_temp.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ------------------------------------------------------------ registry
select is((select count(*)::int from public.embedding_models where is_active), 1, 'exactly one model is active');
select is((select id from public.embedding_models where is_active), 'ollama/bge-m3', 'the default model is active on a fresh database');

select throws_ok(
  $$ insert into public.document_chunks (document_id, content, chunk_index, embedding)
     values ('20000000-0000-0000-0000-000000000001', 'x', 1, pg_temp.onehot(2)) $$,
  '23514', null, 'a vector without a model id is rejected');
select throws_ok(
  $$ insert into public.document_chunks (document_id, content, chunk_index, embedding, embedding_model_id)
     values ('20000000-0000-0000-0000-000000000001', 'x', 1, pg_temp.onehot(2), 'test/other-1024') $$,
  '22000', null, 'a vector whose dimension differs from its model is rejected');
select throws_ok(
  $$ update public.embedding_models set is_active = true where id = 'test/other-1024' $$,
  '23505', null, 'a second active model is impossible');

-- ------------------------------------------- search filters by model + RLS
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
select is(
  (select count(*)::int from public.search_chunks_vector(current_setting('test.q')::extensions.vector, 'ollama/nomic-embed-text-v1.5-prefixed', 10, 0.5)),
  1, 'vector search returns the low chunk only to a low user');
select throws_ok(
  $$ select * from public.search_chunks_vector(current_setting('test.q')::extensions.vector, 'test/other-1024', 10, 0.5) $$,
  '22000', null, 'a query vector of another dimension than its model is an error, never a cross-model comparison');
select is(
  (select count(*)::int from public.search_chunks_vector(current_setting('test.q1024')::extensions.vector, 'ollama/bge-m3', 10, 0.5)),
  1, '1,024-d vector search returns the low chunk only to a low user, and no chunk of another 1,024-d model');
select is(
  (select content from public.search_chunks_vector(current_setting('test.q1024')::extensions.vector, 'test/other-1024', 10, 0.5)),
  'fixture of another model', 'the other 1,024-d model''s search returns only its own chunk');
select is(
  (select count(*)::int from public.search_chunks_vector(null, 'ollama/bge-m3', 10, 0.5)),
  0, 'a NULL query vector returns no dense rows instead of failing');
select ok(
  (select count(*) from public.search_chunks_hybrid(null, 'ollama/bge-m3', 'torque wrench', 10, 0.5)) > 0,
  'hybrid search with a NULL vector still returns its BM25 rows');
select is(
  (select count(*)::int from public.search_chunks_hybrid(current_setting('test.q1024')::extensions.vector, 'ollama/bge-m3', 'secret canary', 10, 0.5)
    where document_id = '20000000-0000-0000-0000-000000000002'),
  0, '1,024-d hybrid search never returns the high canary to a low user');
select is(
  (select count(*)::int from public.search_chunks_hybrid(current_setting('test.q')::extensions.vector, 'ollama/nomic-embed-text-v1.5-prefixed', 'torque wrench', 10, 0.5)
    where document_id::text like '20000000-%'),
  1, 'hybrid search hides the high chunk from a low user');
select is(
  (select count(*)::int
     from public.search_chunks_hybrid(current_setting('test.q')::extensions.vector, 'ollama/nomic-embed-text-v1.5-prefixed', 'secret canary', 10, 0.5)
    where document_id = '20000000-0000-0000-0000-000000000002'),
  0, 'hybrid search never returns the high canary to a low user');

select throws_ok(
  $$ select public.request_embedding_model_switch('test/other-1024') $$,
  '42501', null, 'a non-admin cannot request a model switch');
select is((select count(*)::int from public.reindex_jobs), 0, 'a non-admin cannot read the re-index queue');
select throws_ok(
  $$ select public.complete_reindex_job(1) $$,
  '42501', null, 'only the worker role can complete a job');
select throws_ok(
  $$ update public.embedding_models set is_active = true where id = 'test/other-1024' $$,
  '42501', null, 'a user cannot activate a model directly');

-- ---------------------------------------------------------------- admin
reset role;
select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
select is(
  (select count(*)::int from public.search_chunks_hybrid(current_setting('test.q')::extensions.vector, 'ollama/nomic-embed-text-v1.5-prefixed', 'torque wrench', 10, 0.5)
    where document_id::text like '20000000-%'),
  2, 'an admin finds both chunks');
select is(
  (select count(*)::int from public.search_chunks_vector(current_setting('test.q1024')::extensions.vector, 'ollama/bge-m3', 10, 0.5)),
  2, 'an admin finds both 1,024-d chunks of the queried model, not the other model''s');
select lives_ok(
  $$ select public.request_embedding_model_switch('test/other-1024') $$,
  'an admin can queue a model switch');
select is(
  (select id from public.embedding_models where is_active), 'ollama/bge-m3',
  'the active model does not change until the re-index job completes');


-- -------------------------------------------- prefixes (migration 20261221000500)
reset role;
select is(
  (select id || '|' || query_prefix || '|' || document_prefix from public.embedding_models
    where id = 'ollama/nomic-embed-text-v1.5-prefixed'),
  'ollama/nomic-embed-text-v1.5-prefixed|search_query: |search_document: ',
  'the prefixed nomic model is registered with the model card''s task prefixes');
select throws_ok(
  $$ update public.embedding_models set query_prefix = '' where id = 'ollama/nomic-embed-text-v1.5-prefixed' $$,
  '42501', null, 'the prefixes of a registered model cannot change (stored vectors depend on them)');
select throws_ok(
  $$ update public.embedding_models set dimension = 1024 where id = 'ollama/nomic-embed-text' $$,
  '42501', null, 'the dimension of a registered model cannot change');
select lives_ok(
  $$ update public.embedding_models set is_active = is_active $$,
  'activation can still change');


-- ------------------------------- per-dimension HNSW index (20261222000100)
-- The function's own query, run by a low user under row-level security, must
-- be able to use the 1,024-d HNSW index (per-transaction index scan counter).
-- With a handful of rows the planner rightly prefers the b-tree on
-- embedding_model_id plus a sort, so sequential scans, bitmap scans and sorts
-- are disabled: only an index that matches the partial predicate and the
-- ORDER BY expression can then serve the query. If the query shape stopped
-- matching the index, the planner would fall back to a disabled plan and the
-- counter would stay unchanged.
reset role;
set local enable_seqscan = off;
set local enable_bitmapscan = off;
set local enable_sort = off;
select set_config('test.scans_before', pg_stat_get_xact_numscans('public.idx_document_chunks_embedding_1024'::regclass)::text, true);
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
select is(
  (select count(*)::int from public.search_chunks_vector(current_setting('test.q1024')::extensions.vector, 'ollama/bge-m3', 5, 0.5)),
  1, 'with sequential scans disabled the low user still gets exactly the low chunk');
reset role;
select ok(
  pg_stat_get_xact_numscans('public.idx_document_chunks_embedding_1024'::regclass) > current_setting('test.scans_before')::bigint,
  'search_chunks_vector uses the 1,024-d HNSW index for a 1,024-d model');
reset enable_seqscan;
reset enable_bitmapscan;
reset enable_sort;

select * from finish();
rollback;
