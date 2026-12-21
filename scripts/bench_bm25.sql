-- BM25 latency benchmark on synthetic chunks (worst case: every chunk matches
-- every query term). Runs in one transaction that is rolled back, so the
-- database is left unchanged.
--   docker exec -i supabase_db_qms-ai-assistant psql -qU postgres -v n=20000 < scripts/bench_bm25.sql
\if :{?n}
\else
  \set n 2000
\endif
begin;
insert into public.documents (id, title, file_path, criticality, language)
values ('50000000-0000-0000-0000-000000000001', 'Benchmark', 'bench', 'low', 'en');
insert into public.document_chunks (document_id, content, chunk_index)
select '50000000-0000-0000-0000-000000000001',
       'gauge calibration interval measurement system analysis appraiser part trial number ' || g || ' torque wrench supplier audit', g
  from generate_series(1, :n) g;
insert into auth.users (id, email, raw_user_meta_data, aud, role)
values ('00000000-0000-0000-0000-0000000000d1', 'bench@atlas.test', '{}', 'authenticated', 'authenticated');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true) is not null as ready;
set local role authenticated;
set local statement_timeout = '60s';
\timing on
select count(*) as bm25_cold from public.search_chunks_bm25('How many appraisers, parts and trials do we use for a gauge R&R study?', 10);
select count(*) as bm25_warm from public.search_chunks_bm25('How many appraisers, parts and trials do we use for a gauge R&R study?', 10);
select count(*) as tsrank from public.search_chunks_fulltext('appraisers parts trials gauge study', 10);
\timing off
rollback;
