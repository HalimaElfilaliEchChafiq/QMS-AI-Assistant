-- =============================================
-- Finding A.1.2: the lexical branch was ts_rank_cd (cover density), not BM25,
-- and websearch_to_tsquery joins every query word with AND, so a natural
-- question matched almost nothing (lexical recall@5 = 0.289 on the gold set,
-- reports/eval.md, run "baseline").
--
-- ParadeDB pg_search is not available in the Supabase Postgres image, so this
-- migration implements Okapi BM25 in SQL on top of the existing english
-- tsvector:
--   score(D, Q) = sum over query terms t of
--       idf(t) * tf(t, D) * (k1 + 1) / (tf(t, D) + k1 * (1 - b + b * |D| / avgdl))
--   idf(t)     = ln(1 + (N - df(t) + 0.5) / (df(t) + 0.5))   (Lucene variant, never negative)
-- with tf from tsvector positions and |D| = number of indexed tokens.
--
-- The function is SECURITY INVOKER: N, df and avgdl are computed over the
-- chunks the caller can read (row-level security), so term statistics never
-- reveal anything about documents above the caller's clearance.
-- =============================================

-- Number of indexed tokens of a tsvector (sum of position counts; a lexeme
-- without positions counts once).
create or replace function public.tsvector_token_count(v tsvector)
returns integer
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
    select coalesce(sum(coalesce(array_length(u.positions, 1), 1)), 0)::integer
      from unnest(v) as u;
$$;

comment on function public.tsvector_token_count(tsvector) is 'Token count of a tsvector, used as the BM25 document length.';

-- The generated column below evaluates this function as the role that writes
-- the chunk (the ingestion worker uses service_role).
grant execute on function public.tsvector_token_count(tsvector) to authenticated, service_role;

-- Same text-search configuration as the tsv column (english).
alter table public.document_chunks
    add column if not exists token_count integer
        generated always as (public.tsvector_token_count(to_tsvector('english'::regconfig, content))) stored;

-- Lexeme arrays make the candidate filter (&&) and document frequency (@>)
-- index-backed without building tsquery strings from user input.
create index if not exists idx_document_chunks_lexemes
    on public.document_chunks using gin (tsvector_to_array(tsv));

create or replace function public.search_chunks_bm25(
    search_query text,
    match_count integer default 10,
    k1 float default 1.2,
    b float default 0.75
)
returns table (chunk_id uuid, document_id uuid, content text, chunk_index integer, metadata jsonb, score float)
language sql
stable
security invoker
set search_path = ''
as $$
    -- Plan-robust shape (the planner estimates one row for every CTE, so any
    -- step that joins two large intermediate results can turn quadratic):
    --   * df comes from the candidates themselves (a chunk that contains a
    --     query term is a candidate), in one pass, with no per-term scans;
    --   * scores are summed over (chunk, term) rows that carry the length;
    --   * the top match_count rows are chosen before joining back to the content.
    -- Measured with scripts/bench_bm25.sql; see docs/PERFORMANCE.md.
    with terms as materialized (
        select distinct u.lexeme
          from unnest(to_tsvector('english'::regconfig, coalesce(search_query, ''))) as u
    ),
    query_lexemes as materialized (
        select coalesce(array_agg(t.lexeme), '{}'::text[]) as lexemes from terms t
    ),
    corpus as materialized (
        select count(*)::float as n, coalesce(avg(dc.token_count), 0)::float as avgdl
          from public.document_chunks dc
    ),
    candidates as materialized (
        select dc.id, dc.tsv, dc.token_count
          from public.document_chunks dc, query_lexemes q
         where tsvector_to_array(dc.tsv) operator(pg_catalog.&&) q.lexemes
    ),
    chunk_terms as materialized (
        select c.id, c.token_count, u.lexeme, coalesce(array_length(u.positions, 1), 1)::float as tf
          from candidates c
          cross join lateral unnest(c.tsv) as u
         where u.lexeme in (select t.lexeme from terms t)
    ),
    df as materialized (
        select ct.lexeme, count(*)::float as df from chunk_terms ct group by ct.lexeme
    ),
    top_chunks as materialized (
        select ct.id,
               sum(
                   ln(1 + (corpus.n - df.df + 0.5) / (df.df + 0.5))
                   * (ct.tf * (k1 + 1))
                   / (ct.tf + k1 * (1 - b + b * ct.token_count / greatest(corpus.avgdl, 1)))
               ) as score
          from chunk_terms ct
          join df on df.lexeme = ct.lexeme
          cross join corpus
         group by ct.id
         order by score desc, ct.id
         limit greatest(match_count, 0)
    )
    select dc.id, dc.document_id, dc.content, dc.chunk_index, dc.metadata, t.score
      from top_chunks t
      join public.document_chunks dc on dc.id = t.id
     order by t.score desc, dc.id;
$$;

comment on function public.search_chunks_bm25(text, integer, float, float)
    is 'Okapi BM25 over document_chunks (english tsvector, OR semantics). Statistics are computed over the chunks visible to the caller (RLS).';

revoke execute on function public.search_chunks_bm25(text, integer, float, float) from public, anon;
grant execute on function public.search_chunks_bm25(text, integer, float, float) to authenticated, service_role;

comment on function public.search_chunks_fulltext(text, integer)
    is 'Legacy cover-density ranking (ts_rank_cd, AND semantics). Kept for the evaluation baseline; the application uses search_chunks_bm25.';

-- Hybrid search: dense (HNSW) + BM25, fused with weighted Reciprocal Rank Fusion (k = 60).
create or replace function public.search_chunks_hybrid(
    query_embedding extensions.vector,
    query_model_id text,
    search_query text,
    match_count integer default 10,
    similarity_threshold float default 0.3,
    vector_weight float default 0.6,
    fulltext_weight float default 0.4
)
returns table (
    chunk_id uuid, document_id uuid, content text, chunk_index integer, metadata jsonb,
    similarity float, fulltext_rank float, combined_score float,
    doc_title text, doc_criticality public.criticality_level, doc_type text,
    doc_language text, doc_site text, doc_version text
)
language sql
stable
security invoker
set search_path = ''
as $$
    with vector_results as (
        select v.*, row_number() over (order by v.similarity desc) as rrf_rank
          from public.search_chunks_vector(query_embedding, query_model_id, match_count * 2, similarity_threshold) v
    ),
    lexical_results as (
        select f.*, row_number() over (order by f.score desc) as rrf_rank
          from public.search_chunks_bm25(search_query, match_count * 2) f
    ),
    merged as (
        select coalesce(v.chunk_id, f.chunk_id) as chunk_id,
               coalesce(v.document_id, f.document_id) as document_id,
               coalesce(v.content, f.content) as content,
               coalesce(v.chunk_index, f.chunk_index) as chunk_index,
               coalesce(v.metadata, f.metadata) as metadata,
               coalesce(v.similarity, 0) as similarity,
               coalesce(f.score, 0) as fulltext_rank,
               vector_weight * coalesce(1.0 / (60 + v.rrf_rank), 0)
             + fulltext_weight * coalesce(1.0 / (60 + f.rrf_rank), 0) as combined_score
          from vector_results v
          full outer join lexical_results f on v.chunk_id = f.chunk_id
    )
    select m.chunk_id, m.document_id, m.content, m.chunk_index, m.metadata,
           m.similarity, m.fulltext_rank, m.combined_score,
           d.title, d.criticality, d.doc_type, d.language, d.site, d.version
      from merged m
      join public.documents d on d.id = m.document_id
     order by m.combined_score desc, m.chunk_id
     limit match_count;
$$;
