-- =============================================
-- Review fixes for 20261222000100 (independent review, 2026-12-22).
--
-- 1. A NULL query vector made search_chunks_vector build 'vector()' and fail
--    with a syntax error that echoed the query text; search_chunks_hybrid
--    failed with it instead of returning its BM25 results. It now returns
--    no dense rows, as before the dimension-free change.
-- 2. The dimension-mismatch error is documented on the function.
-- 3. A database that kept its previous embedding model (vectors stored and a
--    re-index job already open when 20261222000100 ran) gets a notice with the
--    step that moves it to BGE-M3.
-- =============================================

-- Loads the pgvector library, which registers hnsw.iterative_scan; without it
-- the SET clause below names an unknown parameter that only a superuser may set.
select '[1]'::extensions.vector;

create or replace function public.search_chunks_vector(
    query_embedding extensions.vector,
    query_model_id text,
    match_count integer default 10,
    similarity_threshold float default 0.3
)
returns table (chunk_id uuid, document_id uuid, content text, chunk_index integer, metadata jsonb, similarity float)
language plpgsql
stable
security invoker
set search_path = ''
set hnsw.iterative_scan = 'relaxed_order'
as $$
declare
    dims integer;
    expected integer;
begin
    -- No query vector (for example the embedder failed upstream): no dense results.
    if query_embedding is null then
        return;
    end if;
    select m.dimension into expected from public.embedding_models m where m.id = query_model_id;
    if expected is null then
        return;
    end if;
    dims := extensions.vector_dims(query_embedding);
    if dims <> expected then
        raise exception 'query embedding has % dimensions but model % produces %', dims, query_model_id, expected
            using errcode = '22000';
    end if;

    -- dims is an integer read from the registry check above, never user text.
    return query execute format(
        $q$
        select r.* from (
            select dc.id, dc.document_id, dc.content, dc.chunk_index, dc.metadata,
                   (1 - (dc.embedding::extensions.vector(%1$s) operator(extensions.<=>) $1::extensions.vector(%1$s)))::float as similarity
              from public.document_chunks dc
             where extensions.vector_dims(dc.embedding) = %1$s
               and dc.embedding_model_id = $2
               and 1 - (dc.embedding::extensions.vector(%1$s) operator(extensions.<=>) $1::extensions.vector(%1$s)) > $4
             order by dc.embedding::extensions.vector(%1$s) operator(extensions.<=>) $1::extensions.vector(%1$s)
             limit $3
        ) r
        order by r.similarity desc
        $q$, dims)
        using query_embedding, query_model_id, match_count, similarity_threshold;
end;
$$;

revoke all on function public.search_chunks_vector(extensions.vector, text, integer, float) from public, anon;
grant execute on function public.search_chunks_vector(extensions.vector, text, integer, float) to authenticated, service_role;

comment on function public.search_chunks_vector(extensions.vector, text, integer, float) is
    'Dense search over the chunks of one embedding model, under the caller''s row-level security. '
    'Returns no rows for a NULL vector or an unknown model; raises SQLSTATE 22000 when the vector''s '
    'dimension differs from the model''s registry entry (vectors of two models are never compared).';

do $$
begin
    if not exists (select 1 from public.embedding_models where id = 'ollama/bge-m3' and is_active)
       and not exists (select 1 from public.reindex_jobs where target_model_id = 'ollama/bge-m3' and status in ('queued', 'running')) then
        raise notice 'The default embedding model ollama/bge-m3 is not active and no re-index job targets it. '
            'After any open job completes, an administrator runs: select public.request_embedding_model_switch(''ollama/bge-m3''); '
            'then the re-index worker (POST /api/admin/embeddings/reindex).';
    end if;
end;
$$;
